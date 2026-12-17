"use client";

import { useEffect, useState, type FormEvent } from "react";
import type { NewWorkout, Workout } from "@/lib/supabase";
import { EXERCISES, GROUP_OF, MUSCLE_GROUPS, OTHER } from "@/lib/exercises";
import { kg, niceDate, today } from "@/lib/format";

type Fields = {
  workout_date: string;
  exercise: string; // a name from the list, or OTHER
  exercise_other: string;
  muscle_group: string;
  sets: string;
  reps: string;
  weight_kg: string;
  notes: string;
};

const empty = (): Fields => ({
  workout_date: today(),
  exercise: "",
  exercise_other: "",
  muscle_group: "",
  sets: "",
  reps: "",
  weight_kg: "",
  notes: "",
});

const fromWorkout = (w: Workout): Fields => {
  const inList = Boolean(GROUP_OF[w.exercise]);
  return {
    workout_date: w.workout_date,
    exercise: inList ? w.exercise : OTHER, // not in the list: show it in the "type it" box
    exercise_other: inList ? "" : w.exercise,
    muscle_group: w.muscle_group ?? "",
    sets: String(w.sets),
    reps: String(w.reps),
    weight_kg: String(w.weight_kg),
    notes: w.notes ?? "",
  };
};

type Msg = { kind: "" | "ok" | "error"; text: string };

export default function WorkoutForm({
  editing,
  onSave,
  onCancelEdit,
}: {
  editing: Workout | null;
  onSave: (row: NewWorkout) => Promise<Workout>;
  onCancelEdit: () => void;
}) {
  const [f, setF] = useState<Fields>(empty);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>({ kind: "", text: "" });

  // When Edit is clicked (or cancelled), fill or clear the form.
  useEffect(() => {
    setF(editing ? fromWorkout(editing) : empty());
    if (editing) setMsg({ kind: "", text: "" });
  }, [editing]);

  const set = (name: keyof Fields) => (e: { target: { value: string } }) =>
    setF((prev) => ({ ...prev, [name]: e.target.value }));

  const onExerciseChange = (e: { target: { value: string } }) => {
    const exercise = e.target.value;
    // fill in the muscle group for you (you can still change it)
    setF((prev) => ({ ...prev, exercise, muscle_group: GROUP_OF[exercise] ?? prev.muscle_group }));
  };

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const exercise = (f.exercise === OTHER ? f.exercise_other : f.exercise).trim();
    const row: NewWorkout = {
      workout_date: f.workout_date,
      exercise,
      muscle_group: f.muscle_group || null,
      sets: Number(f.sets),
      reps: Number(f.reps),
      weight_kg: Number(f.weight_kg),
      notes: f.notes.trim() || null,
    };
    const wasEditing = Boolean(editing);
    setBusy(true);
    setMsg({ kind: "", text: "Saving…" });
    try {
      const saved = await onSave(row);
      if (!wasEditing) setF(empty());
      setMsg({
        kind: "ok",
        text: `${wasEditing ? "Updated" : "Saved"}: ${saved.exercise}, ${saved.sets} × ${saved.reps} at ${kg(saved.weight_kg)}.`,
      });
    } catch (err) {
      console.error(err);
      const notOwner = err instanceof Error && err.message === "not-owner";
      setMsg({
        kind: "error",
        text: notOwner
          ? "Couldn't save this workout to your account. Please sign in again."
          : "Couldn't save. Check every field and try again.",
      });
    } finally {
      setBusy(false);
    }
  }

  const isOther = f.exercise === OTHER;

  return (
    <form className="card form" onSubmit={onSubmit}>
      {editing && (
        <p className="wide edit-banner">
          Editing:{" "}
          <strong>
            {editing.exercise} ({niceDate(editing.workout_date)})
          </strong>
        </p>
      )}
      <label>
        Date
        <input type="date" name="workout_date" value={f.workout_date} onChange={set("workout_date")} required />
      </label>
      <label>
        Exercise
        <select name="exercise" value={f.exercise} onChange={onExerciseChange} required>
          <option value="">Choose an exercise…</option>
          {Object.entries(EXERCISES).map(([group, list]) => (
            <optgroup key={group} label={group}>
              {list.map((ex) => (
                <option key={ex}>{ex}</option>
              ))}
            </optgroup>
          ))}
          <option value={OTHER}>Other (type it)…</option>
        </select>
      </label>
      {isOther && (
        <label>
          Exercise name
          <input
            type="text"
            name="exercise_other"
            placeholder="Type the exercise"
            maxLength={80}
            value={f.exercise_other}
            onChange={set("exercise_other")}
            required
            autoFocus
          />
        </label>
      )}
      <label>
        Muscle group
        <select name="muscle_group" value={f.muscle_group} onChange={set("muscle_group")}>
          <option value="">—</option>
          {MUSCLE_GROUPS.map((g) => (
            <option key={g}>{g}</option>
          ))}
        </select>
      </label>
      <label>
        Sets
        <input type="number" name="sets" min={1} step={1} value={f.sets} onChange={set("sets")} required />
      </label>
      <label>
        Reps
        <input type="number" name="reps" min={1} step={1} value={f.reps} onChange={set("reps")} required />
      </label>
      <label>
        Weight (kg)
        <input
          type="number"
          name="weight_kg"
          min={0}
          step={0.5}
          value={f.weight_kg}
          onChange={set("weight_kg")}
          required
        />
      </label>
      <label className="wide">
        Notes
        <input
          type="text"
          name="notes"
          placeholder="Optional, e.g. felt easy"
          maxLength={200}
          value={f.notes}
          onChange={set("notes")}
        />
      </label>
      <div className="wide form-actions">
        <button type="submit" className="btn" disabled={busy}>
          {editing ? "Save changes" : "Save workout"}
        </button>
        {editing && (
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              onCancelEdit();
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
  );
}
