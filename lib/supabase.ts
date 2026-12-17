import { createClient } from "@supabase/supabase-js";

// The publishable key is meant to be public: what it can do is limited by the
// database rules (policies). Every signed-in person can only see and change their
// own rows and files; visitors who aren't signed in can't read anything.
export const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "https://irmkmrrlrxblndtdeukb.supabase.co";
export const SUPABASE_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "sb_publishable_O7F3XJn9MNPPz27G0d5GxQ_vLnLg6IA";

/** The one client the site uses: it carries the signed-in person's sign-in. */
export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

export type Workout = {
  id: number;
  created_at: string;
  workout_date: string;
  exercise: string;
  muscle_group: string | null;
  sets: number;
  reps: number;
  weight_kg: number;
  notes: string | null;
};

export type NewWorkout = Omit<Workout, "id" | "created_at">;
