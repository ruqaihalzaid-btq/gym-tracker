-- Question 1: Show my workouts, heaviest first.
select exercise, sets, reps, weight_kg, workout_date
from public.workouts
order by weight_kg desc;

-- Question 2: Which exercise has the most weight?
select exercise, max(weight_kg) as top_weight_kg
from public.workouts
group by exercise
order by top_weight_kg desc
limit 1;
