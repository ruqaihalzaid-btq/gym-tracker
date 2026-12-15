"use client";

import { useEffect, useState, type FormEvent } from "react";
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
};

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
};

const empty = (): Fields => ({
  record_date: today(),
  kind: "Consultation",
  title: "",
  doctor: "",
  findings: "",
  recommendations: "",
  follow_up_date: "",
});

const fromRecord = (r: MedicalRecord): Fields => ({
  record_date: r.record_date,
  kind: r.kind,
  title: r.title,
  doctor: r.doctor ?? "",
  findings: r.findings ?? "",
  recommendations: r.recommendations ?? "",
  follow_up_date: r.follow_up_date ?? "",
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

  // AI read-outs (Claude Haiku 5.5 via our /api/medical-summary route)
  type AiState = { loading: boolean; text?: string; error?: string; truncated?: boolean };
  const [summary, setSummary] = useState<AiState | null>(null);
  const [explained, setExplained] = useState<Record<number, AiState>>({});

  async function askAi(recordId?: number): Promise<AiState> {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) return { loading: false, error: "Please sign in again." };
    try {
      const res = await fetch("/api/medical-summary", {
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

  useEffect(() => {
    supabase
      .from("medical_records")
      .select("id, record_date, kind, title, doctor, findings, recommendations, follow_up_date")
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
  };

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
    };
    const wasEditing = editing;
    setBusy(true);
    setMsg({ kind: "", text: "Saving…" });
    const { data, error } = await (wasEditing
      ? supabase.from("medical_records").update(row).eq("id", wasEditing.id).select()
      : supabase.from("medical_records").insert(row).select());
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
          <button type="submit" className="btn" disabled={busy}>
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
              <p>Claude Haiku 5.5 reads all your records and explains them in plain words.</p>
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
              {canChange && explained[r.id] && (
                <AiAnswer
                  state={explained[r.id]}
                  onClose={() => setExplained(({ [r.id]: _gone, ...rest }) => rest)}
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
}: {
  state: { loading: boolean; text?: string; error?: string; truncated?: boolean };
  onClose: () => void;
}) {
  if (state.loading) return <p className="ai-answer ai-loading">Claude is reading…</p>;
  return (
    <div className={`ai-answer ${state.error ? "ai-error" : ""}`} role="status">
      {state.error ? <p>{state.error}</p> : <div className="ai-text">{state.text}</div>}
      {state.truncated && <p className="ai-note">The answer was cut short. Try again for the full version.</p>}
      {!state.error && (
        <p className="ai-note">
          Written by AI (Claude Haiku 5.5) from your records. It can make mistakes and is not medical advice: check
          anything important with your doctor.
        </p>
      )}
      <button type="button" className="link-btn" onClick={onClose}>
        Close
      </button>
    </div>
  );
}
