"use client";

import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { supabase } from "@/lib/supabase";
import { niceDate, today } from "@/lib/format";

/** Private: only the signed-in owner can see and change these (the database enforces it). */
export type MedicalRecord = {
  id: number;
  record_date: string;
  kind: Kind;
  title: string;
  doctor: string | null;
  findings: string | null;
  recommendations: string | null;
  follow_up_date: string | null;
  file_path: string | null;
};

const BUCKET = "medical-files";
const FILE_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp"];
const MAX_FILE_MB = 10;
const COLUMNS = "id, record_date, kind, title, doctor, findings, recommendations, follow_up_date, file_path";

/** "My Report (1).pdf" -> "my-report-1.pdf", so the file name is safe in a storage path. */
const safeName = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9.]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(-80) || "report";

/** Small photos are read badly, so enlarge them (up to 2500 px on the long side) before reading the text. */
async function enlargeForReading(file: File): Promise<Blob> {
  const img = await createImageBitmap(file);
  const scale = Math.min(4, 2500 / Math.max(img.width, img.height));
  if (scale <= 1.2) return file;
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(img.width * scale);
  canvas.height = Math.round(img.height * scale);
  const ctx = canvas.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return new Promise((done) => canvas.toBlob((b) => done(b ?? file), "image/png"));
}

const KINDS = ["Report", "Study", "Consultation"] as const;
type Kind = (typeof KINDS)[number];

type Fields = {
  record_date: string;
  kind: Kind;
  title: string;
  doctor: string;
  findings: string;
  recommendations: string;
  follow_up_date: string;
  file_path: string;
};

const empty = (): Fields => ({
  record_date: today(),
  kind: "Consultation",
  title: "",
  doctor: "",
  findings: "",
  recommendations: "",
  follow_up_date: "",
  file_path: "",
});

const fromRecord = (r: MedicalRecord): Fields => ({
  record_date: r.record_date,
  kind: r.kind,
  title: r.title,
  doctor: r.doctor ?? "",
  findings: r.findings ?? "",
  recommendations: r.recommendations ?? "",
  follow_up_date: r.follow_up_date ?? "",
  file_path: r.file_path ?? "",
});

const byNewest = (a: MedicalRecord, b: MedicalRecord) =>
  b.record_date.localeCompare(a.record_date) || b.id - a.id;

type Msg = { kind: "" | "ok" | "error"; text: string };

export default function MedicalRecords({ canChange }: { canChange: boolean }) {
  const [records, setRecords] = useState<MedicalRecord[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [f, setF] = useState<Fields>(empty);
  const [editing, setEditing] = useState<MedicalRecord | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>({ kind: "", text: "" });
  const [filter, setFilter] = useState<"" | Kind>("");
  const [reading, setReading] = useState<Msg & { busy: boolean }>({ kind: "", text: "", busy: false });
  const fileInput = useRef<HTMLInputElement>(null);

  // AI read-outs (a free AI model via our /api/medical-summary route)
  type AiState = { loading: boolean; text?: string; error?: string; truncated?: boolean };
  const [summary, setSummary] = useState<AiState | null>(null);
  const [explained, setExplained] = useState<Record<number, AiState>>({});
  const [plans, setPlans] = useState<Record<number, AiState>>({});

  async function askAi(recordId?: number, endpoint = "/api/medical-summary"): Promise<AiState> {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) return { loading: false, error: "Please sign in again." };
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(recordId === undefined ? {} : { recordId }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) return { loading: false, error: body.error || "Couldn't get an answer. Please try again." };
      return { loading: false, text: body.text, truncated: body.truncated };
    } catch {
      return { loading: false, error: "Couldn't reach the server. Check your connection." };
    }
  }

  async function getSummary() {
    setSummary({ loading: true });
    setSummary(await askAi());
  }

  async function explain(id: number) {
    setExplained((m) => ({ ...m, [id]: { loading: true } }));
    const result = await askAi(id);
    setExplained((m) => ({ ...m, [id]: result }));
  }

  async function makePlan(id: number) {
    setPlans((m) => ({ ...m, [id]: { loading: true } }));
    const result = await askAi(id, "/api/training-plan");
    setPlans((m) => ({ ...m, [id]: result }));
  }

  useEffect(() => {
    supabase
      .from("medical_records")
      .select(COLUMNS)
      .order("record_date", { ascending: false })
      .order("id", { ascending: false })
      .then(({ data, error }) => {
        if (error) {
          console.error(error);
          setLoadError(true);
        } else {
          setRecords(data as MedicalRecord[]);
        }
        setLoaded(true);
      });
  }, []);

  const set = (name: keyof Fields) => (e: { target: { value: string } }) =>
    setF((prev) => ({ ...prev, [name]: e.target.value }));

  const startEdit = (r: MedicalRecord) => {
    setEditing(r);
    setF(fromRecord(r));
    setMsg({ kind: "", text: "" });
    document.getElementById("medical")?.scrollIntoView({ behavior: "smooth" });
  };

  const stopEdit = () => {
    setEditing(null);
    setF(empty());
    setReading({ kind: "", text: "", busy: false });
  };

  /** Upload a report to the private bucket, then let the AI fill in the form from it. */
  async function onFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!FILE_TYPES.includes(file.type)) {
      setReading({ kind: "error", text: "Please choose a PDF, JPG, PNG or WEBP file.", busy: false });
      return;
    }
    if (file.size > MAX_FILE_MB * 1024 * 1024) {
      setReading({ kind: "error", text: `That file is over ${MAX_FILE_MB} MB. Try a smaller file.`, busy: false });
      return;
    }

    const { data: sessionData } = await supabase.auth.getSession();
    const session = sessionData.session;
    if (!session) {
      setReading({ kind: "error", text: "Please sign in again.", busy: false });
      return;
    }

    setReading({ kind: "", text: "Uploading your file…", busy: true });
    const path = `${session.user.id}/${Date.now()}-${safeName(file.name)}`;
    const { error: upError } = await supabase.storage.from(BUCKET).upload(path, file, { contentType: file.type });
    if (upError) {
      console.error(upError);
      setReading({ kind: "error", text: "Couldn't upload the file. Please try again.", busy: false });
      return;
    }
    setF((prev) => ({ ...prev, file_path: path }));

    // Photos: read the text out of the picture here in the browser (free text recognition).
    // PDFs: the server copies the text out of the PDF itself.
    let photoText: string | undefined;
    if (file.type.startsWith("image/")) {
      setReading({ kind: "", text: "Reading the text in your photo…", busy: true });
      try {
        const { createWorker } = await import("tesseract.js");
        const worker = await createWorker("eng");
        photoText = (await worker.recognize(await enlargeForReading(file))).data.text;
        await worker.terminate();
      } catch (err) {
        console.error(err);
        setReading({
          kind: "error",
          text: "Couldn't read the text in this photo. The file is attached, so you can fill in the form yourself.",
          busy: false,
        });
        return;
      }
    }

    setReading({
      kind: "",
      text: "The free AI is filling in the form from your file… this can take 1 to 3 minutes. Keep this page open.",
      busy: true,
    });
    try {
      const res = await fetch("/api/medical-read", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ path, text: photoText }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.fields) {
        setReading({
          kind: "error",
          text: `${body.error || "The AI couldn't read the file."} The file is attached, so you can fill in the form yourself.`,
          busy: false,
        });
        return;
      }
      const got = body.fields as Omit<Fields, "file_path">;
      setF((prev) => ({
        ...prev,
        kind: got.kind,
        title: got.title || prev.title,
        record_date: got.record_date || prev.record_date,
        doctor: got.doctor || prev.doctor,
        findings: got.findings || prev.findings,
        recommendations: got.recommendations || prev.recommendations,
        follow_up_date: got.follow_up_date || prev.follow_up_date,
      }));
      const unmatched = (body.unmatched ?? []) as string[];
      setReading(
        unmatched.length
          ? {
              kind: "error",
              text: `Filled in, but careful: these numbers in Findings aren't in your file: ${unmatched
                .slice(0, 8)
                .join(", ")}. The AI may have misread or made them up. Fix them against your file before you save.`,
              busy: false,
            }
          : {
              kind: "ok",
              text: "Done: the free AI filled in the form below. Check every field against your file, fix anything wrong, then click Save.",
              busy: false,
            }
      );
    } catch {
      setReading({ kind: "error", text: "Couldn't reach the server. Check your connection.", busy: false });
    }
  }

  /** Take an attached file off a record that hasn't been saved with it yet. */
  async function removeFile() {
    const path = f.file_path;
    setF((prev) => ({ ...prev, file_path: "" }));
    setReading({ kind: "", text: "", busy: false });
    if (path && path !== editing?.file_path) await supabase.storage.from(BUCKET).remove([path]);
  }

  async function openFile(path: string) {
    const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, 60);
    if (error || !data) {
      console.error(error);
      alert("Couldn't open the file. Please try again.");
      return;
    }
    window.open(data.signedUrl, "_blank", "noopener");
  }

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const row = {
      record_date: f.record_date,
      kind: f.kind,
      title: f.title.trim(),
      doctor: f.doctor.trim() || null,
      findings: f.findings.trim() || null,
      recommendations: f.recommendations.trim() || null,
      follow_up_date: f.follow_up_date || null,
      file_path: f.file_path || null,
    };
    const wasEditing = editing;
    setBusy(true);
    setMsg({ kind: "", text: "Saving…" });
    const { data, error } = await (wasEditing
      ? supabase.from("medical_records").update(row).eq("id", wasEditing.id).select(COLUMNS)
      : supabase.from("medical_records").insert(row).select(COLUMNS));
    setBusy(false);
    if (error || !data?.length) {
      console.error(error);
      setMsg({
        kind: "error",
        text: error ? "Couldn't save. Check every field and try again." : "This account isn't allowed to save medical records.",
      });
      return;
    }
    const saved = data[0] as MedicalRecord;
    // Replaced a record's file with a new one: the old file isn't needed any more.
    if (wasEditing?.file_path && wasEditing.file_path !== saved.file_path) {
      await supabase.storage.from(BUCKET).remove([wasEditing.file_path]);
    }
    setRecords((list) =>
      (wasEditing ? list.map((r) => (r.id === saved.id ? saved : r)) : [saved, ...list]).sort(byNewest)
    );
    stopEdit();
    setMsg({ kind: "ok", text: `${wasEditing ? "Updated" : "Saved"}: ${saved.kind.toLowerCase()} "${saved.title}".` });
  }

  async function onDelete(r: MedicalRecord) {
    if (!confirm(`Delete this ${r.kind.toLowerCase()}?\n\n${r.title} (${niceDate(r.record_date)})\n\nThis can't be undone.`)) return;
    const { data, error } = await supabase.from("medical_records").delete().eq("id", r.id).select("id");
    if (error || !data?.length) {
      console.error(error);
      alert("Couldn't delete. Please try again.");
      return;
    }
    if (r.file_path) await supabase.storage.from(BUCKET).remove([r.file_path]);
    setRecords((list) => list.filter((x) => x.id !== r.id));
    if (editing?.id === r.id) stopEdit();
  }

  const shown = records.filter((r) => !filter || r.kind === filter);
  const upcoming = records
    .filter((r) => r.follow_up_date && r.follow_up_date >= today())
    .sort((a, b) => a.follow_up_date!.localeCompare(b.follow_up_date!))[0];

  return (
    <section id="medical" className="section">
      <h2 className="section-title">Medical</h2>
      <p className="private-note">
        🔒 Private: only you can see this section and these records, when you're signed in.
      </p>

      {upcoming && (
        <p className="follow-up-banner">
          Next follow-up: <strong>{niceDate(upcoming.follow_up_date!)}</strong>, for {upcoming.title}
          {upcoming.doctor ? ` (${upcoming.doctor})` : ""}
        </p>
      )}

      {canChange && (
      <form className="card form" onSubmit={onSubmit}>
        {editing && (
          <p className="wide edit-banner">
            Editing: <strong>{editing.title}</strong>
          </p>
        )}
        <div className="wide upload-box">
          <div>
            <strong>Have the report as a file?</strong>
            <p>Upload a PDF or a clear photo and a free AI will fill in this form for you. You check it, then save.</p>
          </div>
          <input
            ref={fileInput}
            type="file"
            accept="application/pdf,image/jpeg,image/png,image/webp"
            onChange={onFile}
            hidden
          />
          <button
            type="button"
            className="btn btn-ghost"
            disabled={reading.busy}
            onClick={() => fileInput.current?.click()}
          >
            {reading.busy ? "Working…" : f.file_path ? "Upload a different file" : "Upload a file"}
          </button>
          {f.file_path && !reading.busy && (
            <p className="upload-attached">
              📎 Attached: {f.file_path.split("/").pop()?.replace(/^\d+-/, "")}{" "}
              <button type="button" className="link-btn" onClick={() => openFile(f.file_path)}>
                Open
              </button>{" "}
              <button type="button" className="link-btn" onClick={removeFile}>
                Remove
              </button>
            </p>
          )}
          {reading.text && (
            <p className={`form-msg ${reading.kind} ${reading.busy ? "ai-loading" : ""}`} role="status">
              {reading.text}
            </p>
          )}
        </div>
        <label>
          Type
          <select name="kind" value={f.kind} onChange={set("kind")} required>
            {KINDS.map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
        </label>
        <label>
          Date
          <input type="date" name="record_date" value={f.record_date} onChange={set("record_date")} required />
        </label>
        <label>
          Follow-up date
          <input type="date" name="follow_up_date" value={f.follow_up_date} onChange={set("follow_up_date")} />
        </label>
        <label className="span-2">
          Title
          <input
            type="text"
            name="title"
            placeholder="e.g. Knee MRI, Blood test, Physio visit"
            maxLength={120}
            value={f.title}
            onChange={set("title")}
            required
          />
        </label>
        <label>
          Doctor, clinic or lab
          <input type="text" name="doctor" maxLength={120} value={f.doctor} onChange={set("doctor")} />
        </label>
        <label className="wide">
          Findings
          <textarea
            name="findings"
            rows={3}
            maxLength={4000}
            placeholder="Results, diagnosis, what the doctor said"
            value={f.findings}
            onChange={set("findings")}
          />
        </label>
        <label className="wide">
          Recommendations
          <textarea
            name="recommendations"
            rows={3}
            maxLength={4000}
            placeholder="Advice, medicine, exercises to avoid or do, next steps"
            value={f.recommendations}
            onChange={set("recommendations")}
          />
        </label>
        <div className="wide form-actions">
          <button type="submit" className="btn" disabled={busy || reading.busy}>
            {editing ? "Save changes" : "Save record"}
          </button>
          {editing && (
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                stopEdit();
                setMsg({ kind: "", text: "" });
              }}
            >
              Cancel
            </button>
          )}
        </div>
        <p className={`form-msg wide ${msg.kind}`} role="status">
          {msg.text}
        </p>
      </form>
      )}

      {canChange && records.length > 0 && (
        <div className="ai-panel card">
          <div className="ai-head">
            <div>
              <h3>Health summary</h3>
              <p>A free AI model reads all your records and explains them in plain words. It can take 1 to 3 minutes.</p>
            </div>
            <button type="button" className="btn" onClick={getSummary} disabled={summary?.loading}>
              {summary?.loading ? "Reading your records…" : summary?.text ? "Summarize again" : "Get my health summary"}
            </button>
          </div>
          {summary && <AiAnswer state={summary} onClose={() => setSummary(null)} />}
        </div>
      )}

      <div className="medical-head">
        <h3>Your records</h3>
        <select aria-label="Filter by type" value={filter} onChange={(e) => setFilter(e.target.value as "" | Kind)}>
          <option value="">All types</option>
          {KINDS.map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
      </div>

      {shown.length ? (
        <div className="medical-list">
          {shown.map((r) => (
            <article key={r.id} className="medical-card card">
              <header>
                <span className={`kind kind-${r.kind.toLowerCase()}`}>{r.kind}</span>
                <span className="medical-date">{niceDate(r.record_date)}</span>
              </header>
              <h4>{r.title}</h4>
              {r.doctor && <p className="medical-doctor">{r.doctor}</p>}
              {r.findings && (
                <div className="medical-field">
                  <span>Findings</span>
                  <p>{r.findings}</p>
                </div>
              )}
              {r.recommendations && (
                <div className="medical-field">
                  <span>Recommendations</span>
                  <p>{r.recommendations}</p>
                </div>
              )}
              {r.follow_up_date && (
                <p className="medical-follow">Follow-up: {niceDate(r.follow_up_date)}</p>
              )}
              {r.file_path && canChange && (
                <button type="button" className="link-btn file-link" onClick={() => openFile(r.file_path!)}>
                  📎 Open the original file
                </button>
              )}
              {canChange && explained[r.id] && (
                <AiAnswer
                  state={explained[r.id]}
                  onClose={() => setExplained(({ [r.id]: _gone, ...rest }) => rest)}
                />
              )}
              {canChange && plans[r.id] && (
                <AiAnswer
                  state={plans[r.id]}
                  title="Your 4-week training plan"
                  onClose={() => setPlans(({ [r.id]: _gone, ...rest }) => rest)}
                />
              )}
              {canChange && (
              <footer>
                <button
                  type="button"
                  className="ai-btn"
                  aria-label={`Explain ${r.title}`}
                  disabled={explained[r.id]?.loading}
                  onClick={() => explain(r.id)}
                >
                  {explained[r.id]?.loading ? "Reading…" : "Explain"}
                </button>
                <button
                  type="button"
                  className="ai-btn"
                  aria-label={`Make a training plan from ${r.title}`}
                  disabled={plans[r.id]?.loading}
                  onClick={() => makePlan(r.id)}
                >
                  {plans[r.id]?.loading ? "Planning…" : "Training plan"}
                </button>
                <button type="button" className="edit-btn" aria-label={`Edit ${r.title}`} onClick={() => startEdit(r)}>
                  Edit
                </button>
                <button type="button" className="delete-btn" aria-label={`Delete ${r.title}`} onClick={() => onDelete(r)}>
                  Delete
                </button>
              </footer>
              )}
            </article>
          ))}
        </div>
      ) : (
        <p className="empty">
          {!loaded
            ? "Loading…"
            : loadError
              ? "Couldn't load your records. Sign out and in again, then refresh."
              : records.length
                ? "No records of this type."
                : canChange
                  ? "No medical records yet. Add your first report, study or consultation above."
                  : "No medical records yet."}
        </p>
      )}
    </section>
  );
}

/** Shows an AI answer (or loading / error), with a reminder that it isn't medical advice. */
function AiAnswer({
  state,
  onClose,
  title,
}: {
  state: { loading: boolean; text?: string; error?: string; truncated?: boolean };
  onClose: () => void;
  title?: string;
}) {
  if (state.loading) return <p className="ai-answer ai-loading">The free AI is working… usually under a minute, sometimes up to 3.</p>;
  return (
    <div className={`ai-answer ${state.error ? "ai-error" : ""}`} role="status">
      {title && !state.error && <h5 className="ai-title">{title}</h5>}
      {state.error ? <p>{state.error}</p> : <div className="ai-text">{state.text}</div>}
      {state.truncated && <p className="ai-note">The answer was cut short. Try again for the full version.</p>}
      {!state.error && (
        <p className="ai-note">
          Written by a free AI model from your records. It can make mistakes and is not medical advice: check
          anything important with your doctor.
        </p>
      )}
      <button type="button" className="link-btn" onClick={onClose}>
        Close
      </button>
    </div>
  );
}
