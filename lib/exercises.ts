// Exercise drop-down, grouped by muscle group.
export const EXERCISES: Record<string, string[]> = {
  Chest: ["Bench press", "Incline bench press", "Decline bench press", "Dumbbell bench press",
    "Incline dumbbell press", "Chest fly (dumbbell)", "Cable crossover", "Pec deck", "Chest press machine",
    "Push-up", "Dips (chest)"],
  Back: ["Deadlift", "Pull-up", "Chin-up", "Lat pulldown", "Barbell row", "Dumbbell row", "Seated cable row",
    "T-bar row", "Machine row", "Face pull", "Straight-arm pulldown", "Back extension", "Rack pull"],
  Legs: ["Squat", "Front squat", "Leg press", "Hack squat", "Romanian deadlift", "Lunge", "Bulgarian split squat",
    "Leg extension", "Lying leg curl", "Seated leg curl", "Hip thrust", "Glute bridge", "Goblet squat",
    "Step-up", "Hip abduction", "Hip adduction", "Standing calf raise", "Seated calf raise"],
  Shoulders: ["Overhead press", "Dumbbell shoulder press", "Arnold press", "Shoulder press machine",
    "Lateral raise", "Cable lateral raise", "Front raise", "Rear delt fly", "Reverse pec deck", "Upright row",
    "Shrug"],
  Arms: ["Barbell curl", "Dumbbell curl", "Hammer curl", "Preacher curl", "Cable curl", "Concentration curl",
    "Triceps pushdown", "Overhead triceps extension", "Skull crusher", "Close-grip bench press", "Dips (triceps)",
    "Triceps kickback", "Wrist curl"],
  Core: ["Plank", "Crunch", "Cable crunch", "Hanging leg raise", "Lying leg raise", "Russian twist", "Ab wheel",
    "Sit-up", "Side plank", "Mountain climber", "Dead bug"],
  "Full body": ["Clean and press", "Power clean", "Snatch", "Thruster", "Kettlebell swing", "Burpee",
    "Farmer's walk", "Sled push", "Battle ropes", "Rowing machine", "Treadmill", "Stationary bike",
    "Elliptical", "Stair climber", "Jump rope"],
};

export const MUSCLE_GROUPS = ["Chest", "Back", "Legs", "Shoulders", "Arms", "Core", "Full body"];

/** Which muscle group an exercise from the list belongs to. */
export const GROUP_OF: Record<string, string> = Object.fromEntries(
  Object.entries(EXERCISES).flatMap(([group, list]) => list.map((ex) => [ex, group]))
);

/** Value of the "Other (type it)…" choice. */
export const OTHER = "__other__";
