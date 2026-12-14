-- Adds 3 workouts from this week. id and created_at fill themselves in.
insert into public.workouts (workout_date, exercise, muscle_group, sets, reps, weight_kg, notes) values
  ('2026-12-13', 'Bench press', 'Chest', 4, 10, 60, null),
  ('2026-12-14', 'Squat', 'Legs', 3, 8, 80, null),
  ('2026-12-15', 'Deadlift', 'Back', 3, 5, 100, null);
