"use client";

// Upload a medical report PDF -> a free AI turns it into a 4-week training schedule,
// which is saved in the private training_plans table and shown as a timetable.
import { useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { niceDate } from "@/lib/format";
import type { Schedule } from "@/lib/medicalPrompt";

const BUCKET = "medical-files";
const MAX_FILE_MB = 10;

type Plan = {
  id: number;
  created_at: string;
  title: string;
  source: string | null;
  medical_record_id: number | null;
  file_path: string | null;
  schedule: Schedule;
};

const safeName = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9.]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(-80) || "report.pdf";

export default function TrainingSchedule() {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [openId, setOpenId] = useState<number | null>(null);
  const [week, setWeek] = useState(0);
  const [bucketFiles, setBucketFiles] = useState<{ path: string; name: string }[]>([]);
  const [picked, setPicked] = useState("");
  const [status, setStatus] = useState<{ busy: boolean; text: string; error?: boolean }>({ busy: false, text: "" });
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    supabase
      .from("training_plans")
      .select("*")
      .order("created_at", { ascending: false })
      .then(({ data, error }) => {
        if (error) console.error(error);
        const list = (data ?? []) as Plan[];
        setPlans(list);
        setOpenId(list[0]?.id ?? null);
        setLoaded(true);
      });
    loadBucketFiles();
  }, []);

  /** The PDFs already stored in my private bucket folder. */
  async function loadBucketFiles() {
    const { data: s } = await supabase.auth.getSession();
    const uid = s.session?.user.id;
    if (!uid) return;
    const { data, error } = await supabase.storage
      .from(BUCKET)
      .list(uid, { limit: 100, sortBy: { column: "created_at", order: "desc" } });
    if (error) return console.error(error);
    const pdfs = (data ?? [])
      .filter((f) => f.name.toLowerCase().endsWith(".pdf"))
      .map((f) => ({ path: `${uid}/${f.name}`, name: f.name.replace(/^\d+-/, "") }));
    setBucketFiles(pdfs);
    setPicked((p) => p || pdfs[0]?.path || "");
  }

  /** Ask the server to read a PDF from the bucket and save a schedule from it. */
  async function makeSchedule(path: string, name: string, uploadedNow: boolean) {
    const { data: s } = await supabase.auth.getSession();
    const session = s.session;
    if (!session) {
      setStatus({ busy: false, error: true, text: "Please sign in again." });
      return;
    }
    setStatus({ busy: true, text: "The free AI is reading your report from the bucket and building your schedule… usually under a minute." });
    const failed = async (text: string) => {
      if (uploadedNow) await supabase.storage.from(BUCKET).remove([path]); // don't keep a file with no schedule
      setStatus({ busy: false, error: true, text });
    };
    try {
      const res = await fetch("/api/training-schedule", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ path, name }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.plan) return failed(data.error ?? "Something went wrong. Please try again.");
      const plan = data.plan as Plan;
      setPlans((list) => [plan, ...list]);
      setOpenId(plan.id);
      setWeek(0);
      setStatus({ busy: false, text: "Done! Your new schedule is below. Check it with your doctor or coach." });
      if (uploadedNow) loadBucketFiles();
    } catch (err) {
      console.error(err);
      await failed("Couldn't reach the server. Please try again.");
    }
  }

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.type !== "application/pdf") {
      setStatus({ busy: false, error: true, text: "Please choose a PDF medical report." });
      return;
    }
    if (file.size > MAX_FILE_MB * 1024 * 1024) {
      setStatus({ busy: false, error: true, text: `That file is too big (max ${MAX_FILE_MB} MB).` });
      return;
    }
    const { data: s } = await supabase.auth.getSession();
    const session = s.session;
    if (!session) {
      setStatus({ busy: false, error: true, text: "Please sign in again." });
      return;
    }

    setStatus({ busy: true, text: "Uploading your report…" });
    const path = `${session.user.id}/${Date.now()}-${safeName(file.name)}`;
    const { error: upError } = await supabase.storage.from(BUCKET).upload(path, file, { contentType: file.type });
    if (upError) {
      console.error(upError);
      setStatus({ busy: false, error: true, text: "Couldn't upload the file. Please try again." });
      return;
    }

    await makeSchedule(path, file.name, true);
  }

  async function remove(p: Plan) {
    if (!confirm(`Delete this training schedule?\n\n${p.title}\n\nThis can't be undone.`)) return;
    const { data, error } = await supabase.from("training_plans").delete().eq("id", p.id).select();
    if (error || !data?.length) {
      console.error(error);
      alert("Couldn't delete. Please try again.");
      return;
    }
    // Keep the PDF in the bucket if a medical record or another schedule still uses it.
    if (p.file_path) {
      const { count } = await supabase
        .from("medical_records")
        .select("id", { count: "exact", head: true })
        .eq("file_path", p.file_path);
      const usedByPlan = plans.some((x) => x.id !== p.id && x.file_path === p.file_path);
      if (!count && !usedByPlan) {
        await supabase.storage.from(BUCKET).remove([p.file_path]);
        setBucketFiles((list) => list.filter((f) => f.path !== p.file_path));
      }
    }
    setPlans((list) => list.filter((x) => x.id !== p.id));
    if (openId === p.id) setOpenId(null);
  }

  async function openFile(path: string) {
    const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, 60);
    if (error || !data) return alert("Couldn't open the file. Please try again.");
    window.open(data.signedUrl, "_blank", "noopener");
  }

  const open = plans.find((p) => p.id === openId) ?? null;
  const s = open?.schedule;
  const shownWeek = s?.weeks[Math.min(week, (s?.weeks.length ?? 1) - 1)];

  return (
    <section id="schedule" className="section">
      <h2 className="section-title">Training schedule</h2>

      <div className="card upload-box schedule-upload">
        <div>
          <strong>Turn a medical report into a training schedule</strong>
          <p>
            Upload your report as a PDF. A free AI reads it, follows the doctor&apos;s advice and your recent workouts,
            and makes a 4-week schedule with exercises, sets, reps and kg. It&apos;s saved here, private to you.
          </p>
        </div>
        <input ref={fileInput} type="file" accept="application/pdf" onChange={onFile} hidden />
        <button type="button" className="btn" disabled={status.busy} onClick={() => fileInput.current?.click()}>
          {status.busy ? "Working…" : "Upload medical PDF"}
        </button>
        {bucketFiles.length > 0 && (
          <div className="bucket-pick">
            <label>
              Or use a PDF already in your bucket
              <select value={picked} onChange={(e) => setPicked(e.target.value)} disabled={status.busy}>
                {bucketFiles.map((f) => (
                  <option key={f.path} value={f.path}>
                    {f.name}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="btn btn-ghost"
              disabled={status.busy || !picked}
              onClick={() => makeSchedule(picked, bucketFiles.find((f) => f.path === picked)?.name ?? "PDF", false)}
            >
              Make schedule
            </button>
          </div>
        )}
        {status.text && (
          <p className={`form-msg ${status.error ? "ai-error" : ""}`} role="status">
            {status.text}
          </p>
        )}
      </div>

      {loaded && plans.length > 1 && (
        <div className="schedule-list">
          {plans.map((p) => (
            <button
              key={p.id}
              type="button"
              className={`chip ${p.id === openId ? "active" : ""}`}
              onClick={() => {
                setOpenId(p.id);
                setWeek(0);
              }}
            >
              {p.title} · {niceDate(p.created_at.slice(0, 10))}
            </button>
          ))}
        </div>
      )}

      {loaded && !plans.length && <p className="empty">No schedules yet. Upload a medical PDF to make your first one.</p>}

      {open && s && shownWeek && (
        <article className="card schedule">
          <header className="schedule-head">
            <div>
              <h3>{s.title}</h3>
              <p className="record-meta">
                From: {open.source ?? "medical report"} · made {niceDate(open.created_at.slice(0, 10))}
              </p>
            </div>
            <div className="schedule-actions">
              {open.file_path && (
                <button type="button" className="link-btn" onClick={() => openFile(open.file_path!)}>
                  📎 Report
                </button>
              )}
              <button type="button" className="link-btn" onClick={() => window.print()}>
                🖨 Print
              </button>
              <button type="button" className="link-btn danger" onClick={() => remove(open)}>
                Delete
              </button>
            </div>
          </header>

          {s.summary && <p className="schedule-summary">{s.summary}</p>}

          <div className="week-tabs" role="tablist">
            {s.weeks.map((w, i) => (
              <button
                key={w.week}
                type="button"
                role="tab"
                aria-selected={i === week}
                className={`chip ${i === week ? "active" : ""}`}
                onClick={() => setWeek(i)}
              >
                Week {w.week}
              </button>
            ))}
          </div>
          {shownWeek.focus && <p className="week-focus">Focus: {shownWeek.focus}</p>}

          <div className="day-grid">
            {shownWeek.sessions.map((d) => (
              <div key={d.day} className="day-card">
                <h4>{d.day}</h4>
                <ul>
                  {d.exercises.map((e, i) => (
                    <li key={i}>
                      <span className="ex-name">{e.name}</span>
                      <span className="ex-dose">
                        {e.sets} × {e.reps}
                        {e.weight_kg != null ? ` · ${e.weight_kg} kg` : ""}
                      </span>
                      {e.note && <span className="ex-note">{e.note}</span>}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
          <p className="record-meta">Days not listed are rest days.</p>

          <div className="schedule-notes">
            {s.avoid.length > 0 && (
              <div>
                <h4>What to avoid</h4>
                <ul>{s.avoid.map((a, i) => <li key={i}>{a}</li>)}</ul>
              </div>
            )}
            {s.warning_signs.length > 0 && (
              <div className="warn">
                <h4>Stop if you notice</h4>
                <ul>{s.warning_signs.map((a, i) => <li key={i}>{a}</li>)}</ul>
              </div>
            )}
            {s.train_harder_when && (
              <div>
                <h4>When to train harder again</h4>
                <p>{s.train_harder_when}</p>
              </div>
            )}
          </div>
          <p className="record-meta">
            Made by a free AI from your report. It is not medical advice: check it with your doctor or coach.
          </p>
        </article>
      )}
    </section>
  );
}
