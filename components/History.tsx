"use client";

import { useState } from "react";
import type { Workout } from "@/lib/supabase";
import { kg, niceDate } from "@/lib/format";

export default function History({
  workouts,
  loaded,
  loadError,
  canChange,
  onEdit,
  onDelete,
}: {
  workouts: Workout[];
  loaded: boolean;
  loadError: boolean;
  /** Show Edit and Delete buttons (signed in). The database still decides who may change rows. */
  canChange: boolean;
  onEdit: (w: Workout) => void;
  onDelete: (w: Workout) => Promise<void>;
}) {
  const [group, setGroup] = useState("");
  const [sort, setSort] = useState<"date" | "weight">("date");
  const [deletingId, setDeletingId] = useState<number | null>(null);

  const groups = [...new Set(workouts.map((w) => w.muscle_group).filter(Boolean) as string[])].sort();
  let rows = workouts.filter((w) => !group || w.muscle_group === group);
  if (sort === "weight") rows = [...rows].sort((a, b) => b.weight_kg - a.weight_kg);
  const cols = canChange ? 7 : 6;

  const emptyText = !loaded
    ? "Loading…"
    : loadError
      ? "Couldn't load workouts. Check your connection and refresh."
      : "No workouts here yet.";

  return (
    <section id="history" className="section">
      <div className="history-head">
        <h2 className="section-title">History</h2>
        <div className="filters">
          <select aria-label="Filter by muscle group" value={group} onChange={(e) => setGroup(e.target.value)}>
            <option value="">All muscle groups</option>
            {groups.map((g) => (
              <option key={g}>{g}</option>
            ))}
          </select>
          <select aria-label="Sort" value={sort} onChange={(e) => setSort(e.target.value as "date" | "weight")}>
            <option value="date">Newest first</option>
            <option value="weight">Heaviest first</option>
          </select>
        </div>
      </div>
      <div className="card table-wrap">
        <table>
          <thead>
            <tr>
              <th>Date</th>
              <th>Exercise</th>
              <th>Muscle group</th>
              <th>Sets × reps</th>
              <th>Weight</th>
              <th>Notes</th>
              {canChange && (
                <th>
                  <span className="sr-only">Edit or delete</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {rows.length ? (
              rows.map((w) => {
                const label = `${w.exercise} on ${niceDate(w.workout_date)}`;
                return (
                  <tr key={w.id}>
                    <td>{niceDate(w.workout_date)}</td>
                    <td className="ex">{w.exercise}</td>
                    <td>{w.muscle_group ? <span className="tag">{w.muscle_group}</span> : "—"}</td>
                    <td>
                      {w.sets} × {w.reps}
                    </td>
                    <td className="weight">{kg(w.weight_kg)}</td>
                    <td className="notes">{w.notes || "—"}</td>
                    {canChange && (
                      <td className="actions">
                        <button type="button" className="edit-btn" aria-label={`Edit ${label}`} onClick={() => onEdit(w)}>
                          Edit
                        </button>
                        <button
                          type="button"
                          className="delete-btn"
                          aria-label={`Delete ${label}`}
                          disabled={deletingId === w.id}
                          onClick={async () => {
                            setDeletingId(w.id);
                            await onDelete(w);
                            setDeletingId(null);
                          }}
                        >
                          {deletingId === w.id ? "Deleting…" : "Delete"}
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })
            ) : (
              <tr>
                <td colSpan={cols} className="empty">
                  {emptyText}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
