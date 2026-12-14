-- Creates the workouts table: one row = one exercise you did.
create table public.workouts (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  workout_date date not null default current_date,
  exercise text not null,
  muscle_group text,
  sets integer not null check (sets > 0),
  reps integer not null check (reps > 0),
  weight_kg numeric(6,2) not null check (weight_kg >= 0),
  notes text
);

-- Locks the table so only you (via Supabase / Claude) can read it, not the public internet.
alter table public.workouts enable row level security;
