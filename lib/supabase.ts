import { createClient } from "@supabase/supabase-js";

// The publishable key is meant to be public: what it can do is limited by the
// rules (policies) on the workouts table. Visitors can only view; only my
// signed-in account (on the owners list) can add, edit and delete.
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "https://irmkmrrlrxblndtdeukb.supabase.co";
const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "sb_publishable_O7F3XJn9MNPPz27G0d5GxQ_vLnLg6IA";

/** Signed-in client: used for sign-in and for adding, editing and deleting. */
export const supabase = createClient(supabaseUrl, supabaseKey);

/** Read-only client that never sends a sign-in, so viewing still works even if a saved sign-in has gone bad. */
export const supabasePublic = createClient(supabaseUrl, supabaseKey, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: "ironlog-public" },
});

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
