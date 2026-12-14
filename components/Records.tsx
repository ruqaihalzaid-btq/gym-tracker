import type { Workout } from "@/lib/supabase";
import { kg, niceDate } from "@/lib/format";

/** The heaviest set of each exercise, heaviest first. */
export default function Records({ workouts }: { workouts: Workout[] }) {
  const best: Record<string, Workout> = {};
  for (const w of workouts) {
    const key = w.exercise.trim().toLowerCase();
    if (!best[key] || w.weight_kg > best[key].weight_kg) best[key] = w;
  }
  const list = Object.values(best).sort((a, b) => b.weight_kg - a.weight_kg);

  if (!list.length) return <p className="empty">No records yet. Log your first workout above.</p>;

  return (
    <div className="records">
      {list.map((w, i) => (
        <article key={w.id} className={`record ${i === 0 ? "top" : ""}`}>
          <span className="record-group">{w.muscle_group || "—"}</span>
          <h3>{w.exercise}</h3>
          <p className="record-weight">{kg(w.weight_kg)}</p>
          <p className="record-meta">
            {w.sets} × {w.reps} · {niceDate(w.workout_date)}
          </p>
        </article>
      ))}
    </div>
  );
}
