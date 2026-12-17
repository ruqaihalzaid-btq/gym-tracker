"use client";

import { useCallback, useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase, type NewWorkout, type Workout } from "@/lib/supabase";
import { kg, niceDate } from "@/lib/format";
import AuthBox from "./AuthBox";
import WorkoutForm from "./WorkoutForm";
import Records from "./Records";
import History from "./History";
import MedicalRecords from "./MedicalRecords";
import TrainingSchedule from "./TrainingSchedule";
import Gallery from "./Gallery";

const byNewest = (a: Workout, b: Workout) => b.workout_date.localeCompare(a.workout_date) || b.id - a.id;
// numeric columns can come back as strings: make them numbers
const clean = (w: Workout): Workout => ({ ...w, weight_kg: Number(w.weight_kg) });

export default function Tracker() {
  const [workouts, setWorkouts] = useState<Workout[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  const [editing, setEditing] = useState<Workout | null>(null);

  const userId = session?.user.id;
  const [isAdmin, setIsAdmin] = useState(false);
  const [isPhotographer, setIsPhotographer] = useState(false);

  // Admins are the accounts on the owners list (each account can only see its own row there).
  useEffect(() => {
    setIsAdmin(false);
    setIsPhotographer(false);
    if (!userId) return;
    // Photographers were chosen at sign-up (each account can only see its own row).
    supabase
      .from("photographers")
      .select("user_id")
      .eq("user_id", userId)
      .maybeSingle()
      .then(({ data }) => setIsPhotographer(Boolean(data)));
    supabase
      .from("owners")
      .select("user_id")
      .eq("user_id", userId)
      .maybeSingle()
      .then(({ data }) => setIsAdmin(Boolean(data)));
  }, [userId]);

  // Each person sees only their own workouts (the database enforces it).
  useEffect(() => {
    setWorkouts([]);
    setLoadError(false);
    if (!userId) {
      setLoaded(true);
      return;
    }
    setLoaded(false);
    supabase
      .from("workouts")
      .select("*")
      .order("workout_date", { ascending: false })
      .order("id", { ascending: false })
      .then(({ data, error }) => {
        if (error) {
          console.error(error);
          setLoadError(true);
        } else {
          setWorkouts((data as Workout[]).map(clean));
        }
        setLoaded(true);
      });
  }, [userId]);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_event, s) => {
      setSession(s);
      if (!s) setEditing(null);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  /** Add a new workout, or save changes to the one being edited. Returns the saved row. */
  const saveWorkout = useCallback(
    async (row: NewWorkout): Promise<Workout> => {
      const query = editing
        ? supabase.from("workouts").update(row).eq("id", editing.id).select()
        : supabase.from("workouts").insert(row).select();
      const { data, error } = await query;
      if (error) throw error;
      // The database refuses quietly (no rows back) if the row isn't this account's.
      if (!data?.length) throw new Error("not-owner");
      const saved = clean(data[0] as Workout);
      setWorkouts((list) =>
        (editing ? list.map((w) => (w.id === saved.id ? saved : w)) : [saved, ...list]).sort(byNewest)
      );
      setEditing(null);
      return saved;
    },
    [editing]
  );

  const deleteWorkout = useCallback(
    async (w: Workout) => {
      const what = `${w.exercise}, ${w.sets} × ${w.reps} at ${kg(w.weight_kg)} (${niceDate(w.workout_date)})`;
      if (!confirm(`Delete this workout?\n\n${what}\n\nThis can't be undone.`)) return;
      const { data, error } = await supabase.from("workouts").delete().eq("id", w.id).select();
      if (error || !data?.length) {
        console.error(error);
        alert(error ? "Couldn't delete. Please try again." : "This account isn't allowed to delete workouts.");
        return;
      }
      setWorkouts((list) => list.filter((x) => x.id !== w.id));
      if (editing?.id === w.id) setEditing(null);
    },
    [editing]
  );

  const startEdit = (w: Workout) => {
    setEditing(w);
    document.getElementById("log")?.scrollIntoView({ behavior: "smooth" });
  };

  const heaviest = workouts.reduce<Workout | null>(
    (top, w) => (!top || w.weight_kg > top.weight_kg ? w : top),
    null
  );
  const volume = workouts.reduce((sum, w) => sum + w.sets * w.reps * w.weight_kg, 0);
  const show = (text: string) => (session && loaded ? text : "–");

  return (
    <>
      <header className="nav">
        <a href="#top" className="logo">
          IRON<span>LOG</span>
        </a>
        <nav>
          <a href="#log">{session ? "Log" : "Sign in"}</a>
          {session && <a href="#records">Records</a>}
          {session && <a href="#history">History</a>}
          {session && <a href="#gallery">Gallery</a>}
          {session && <a href="#schedule">Schedule</a>}
          {session && <a href="#medical">Medical</a>}
          {session && <a href="/profile">Profile</a>}
          {isAdmin && <a href="/admin">Admin</a>}
        </nav>
      </header>

      <main id="top">
        <section className="hero">
          <div className="hero-inner">
            <p className="eyebrow">Your personal gym tracker</p>
            <h1>
              Lift. Log.
              <br />
              <span>Get stronger.</span>
            </h1>
            <p className="lead">
              Every set, rep and kilo in one place. Create a free account: your workouts, medical records and
              training schedules are private to you.
            </p>
            <a href="#log" className="btn">
              {session ? "Log a workout" : "Sign in or create an account"}
            </a>
          </div>
          <div className="stats" aria-live="polite">
            <div className="stat">
              <strong>{show(String(workouts.length))}</strong>
              <span>Exercises logged</span>
            </div>
            <div className="stat">
              <strong>{show(heaviest ? kg(heaviest.weight_kg) : "–")}</strong>
              <span>Heaviest lift</span>
            </div>
            <div className="stat">
              <strong>{show(kg(volume))}</strong>
              <span>Total volume</span>
            </div>
          </div>
        </section>

        <section id="log" className="section">
          <h2 className="section-title">{session ? "Log a workout" : "Sign in"}</h2>
          {session ? (
            <>
              <p className="signed-in">
                Signed in as <strong>{session.user.email}</strong>
                <button type="button" className="link-btn" onClick={() => supabase.auth.signOut()}>
                  Sign out
                </button>
              </p>
              <WorkoutForm editing={editing} onSave={saveWorkout} onCancelEdit={() => setEditing(null)} />
            </>
          ) : (
            <AuthBox />
          )}
        </section>

        {session && (
          <>
            <section id="records" className="section">
              <h2 className="section-title">Personal records</h2>
              <Records workouts={workouts} />
            </section>

            <History
              workouts={workouts}
              loaded={loaded}
              loadError={loadError}
              canChange
              onEdit={startEdit}
              onDelete={deleteWorkout}
            />
          </>
        )}

        {/* Private: only shown when signed in, and the database only returns your own records. */}
        {session && <Gallery key={`gallery-${session.user.id}`} userId={session.user.id} isPhotographer={isPhotographer} />}
        {session && <TrainingSchedule key={`plan-${session.user.id}`} />}
        {session && <MedicalRecords key={session.user.id} canChange />}
      </main>

      <footer className="footer">IRONLOG · Gym Tracker · data in Supabase</footer>
    </>
  );
}
