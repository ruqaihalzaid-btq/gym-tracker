-- Lets the website (and anyone with its link) VIEW and ADD workouts.
-- It still cannot change (UPDATE) or delete (DELETE) rows: there is no rule for that.
create policy "Anyone can view workouts"
  on public.workouts for select
  to anon, authenticated
  using (true);

create policy "Anyone can add workouts"
  on public.workouts for insert
  to anon, authenticated
  with check (true);
