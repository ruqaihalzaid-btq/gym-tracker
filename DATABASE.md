# Gym Tracker – Database

My Gym Tracker remembers **workouts**: every exercise I do at the gym, with its sets, reps and weight.

- **Live website:** https://gym-tracker-gamma-steel.vercel.app (a Next.js app: run it on your computer with `npm install` then `npm run dev`)
- **Where:** Supabase project `gym-tracker` (region eu-central-1, Frankfurt)
- **Table:** `workouts`
- **One row =** one exercise I did on one day (for example: bench press, 4 × 10 at 60 kg)

## Columns

| Column | Type | Must be filled? | Why it's there |
|---|---|---|---|
| `id` | number (fills itself in) | yes | Gives every row its own number, so no two rows get mixed up. |
| `created_at` | date + time (fills itself in) | yes | When I added the row to the database. |
| `workout_date` | date (today, if I leave it empty) | yes | The day I actually trained. I can filter by it ("today's workout"). |
| `exercise` | text | yes | The name of the exercise, like *Squat*. I filter by this. |
| `muscle_group` | text | no | Which part of the body: *Chest*, *Legs*, *Back*… I filter by this. |
| `sets` | whole number | yes | How many sets I did. Must be more than 0. |
| `reps` | whole number | yes | How many repetitions in each set. Must be more than 0. |
| `weight_kg` | number (with decimals, like 62.5) | yes | The weight in kilograms. A number, not text, so I can sort it and find the heaviest. |
| `notes` | text | no | Anything extra, like "felt easy" or "new personal best". |

Row Level Security is switched on. Two rules (policies) on `workouts`:

- **Anyone can view workouts**: the website can read rows, no sign-in needed.
- **Only owners can add workouts**: you must be signed in on the website, and your account must be on the `owners` list. Only my account is on it.

- **Only owners can edit workouts**: when I'm signed in, each row in History has an Edit button. It opens the workout in the form so I can change it. Nobody else can edit.
- **Only owners can delete workouts**: when I'm signed in, each row in History has a Delete button. Nobody else can delete.

The `owners` table holds the accounts that may add workouts. It has no rules, so the website can't read or change it.

## Medical records (private)

Table `medical_records` keeps my medical **reports**, **studies** and doctor **consultations**: date, type, title, doctor/clinic/lab, findings, recommendations and a follow-up date.

These are **private**. The website only shows the Medical section when I'm signed in. The database has one rule: only a signed-in account on the `owners` list can view, add, edit or delete, and only its own records. Visitors can't even read the table. (For a short time they were public: see `09_…` and `10_…`.)

### AI health summary

When I'm signed in, the Medical section has a **Get my health summary** button, and each record has an **Explain** button. They send my records to a **free** AI model through OpenRouter and show a plain-language summary. The free models are listed in `supabase/functions/medical-ai/medicalPrompt.ts` (`FREE_MODELS`); if one is busy, OpenRouter tries the next. They cost nothing but can take 1 to 3 minutes, and sometimes they're all busy. This happens in the Supabase Edge Function `medical-ai` (`supabase/functions/medical-ai/index.ts`), which only reads the records the database lets my signed-in account see.

**Where the AI runs, and where the key is:** all AI features run in one Supabase Edge Function, `medical-ai`. The site calls it with `supabase.functions.invoke("medical-ai", …)` (`lib/ai.ts`), which sends my sign-in. The function reads my records and the private bucket **with my own sign-in**, so the same privacy rules apply. The OpenRouter key is stored only as a Supabase Edge Function secret named `OPENROUTER_API_KEY` (Supabase → Edge Functions → Secrets). It is **not** in Vercel, not in the code and never sent to the browser. Vercel only serves the pages.

### Upload a medical file, AI fills in the form

In the Medical form there's an **Upload a file** button. I choose a PDF or a photo of a report (up to 10 MB) and:

1. The file is saved in a **private storage bucket** called `medical-files`, in a folder named after my account. Only my signed-in account (on the owners list) can upload, open or delete files there. Visitors get nothing.
2. The file's **text** is read first: for a PDF, the server copies the text out of it; for a photo, my browser reads the text in the picture (free text recognition, `tesseract.js`). A scanned PDF has no text, so for those I upload a photo of each page instead.
3. The Edge Function (action `read`) reads the file from the bucket and sends the text to a free AI model through OpenRouter, which fills in the form: type, title, date, doctor/lab, findings (every value with its unit and normal range), recommendations and follow-up date. If the findings contain a number that isn't in the file's text, the form warns me, because free models can make things up.
4. **Nothing is saved until I check the form and click Save.** The record then keeps a link to its file (the new `file_path` column), with an **Open the original file** button. Deleting the record deletes its file too.

### Training plan from a medical record

Each medical record has a **Training plan** button. The Edge Function (action `plan`) reads that record, the full text of its PDF if one is attached, and my last 30 workouts, then asks a free AI model for a 4-week gym plan: what the report means for training, a weekly schedule, each week's exercises with sets, reps and weights in kg, what to avoid, warning signs to stop, and when to train harder again. The doctor's advice in the record always comes first. It's shown on the page, not saved.

The best free model in my tests (Dec 2026) was `meta/muse-ember-1.1:free`: it read a lab report's text correctly 3 times out of 3 and wrote the plan in about 10 seconds. It's first in `FREE_MODELS`, with two slower free models as backups. It's only ever given text, never pictures, because with a picture it made up a different report.

## My 3 rows

| id | workout_date | exercise | muscle_group | sets | reps | weight_kg |
|---|---|---|---|---|---|---|
| 1 | 2026-12-13 | Bench press | Chest | 4 | 10 | 60 |
| 2 | 2026-12-14 | Squat | Legs | 3 | 8 | 80 |
| 3 | 2026-12-15 | Deadlift | Back | 3 | 5 | 100 |

## My 2 questions

### 1. Show my workouts, heaviest first

```sql
select exercise, sets, reps, weight_kg, workout_date
from public.workouts
order by weight_kg desc;
```

**Claude's answer:**

1. Deadlift – 3 × 5 at **100 kg** (15 Dec)
2. Squat – 3 × 8 at **80 kg** (14 Dec)
3. Bench press – 4 × 10 at **60 kg** (13 Dec)

### 2. Which exercise has the most weight?

```sql
select exercise, max(weight_kg) as top_weight_kg
from public.workouts
group by exercise
order by top_weight_kg desc
limit 1;
```

**Claude's answer:** **Deadlift**, at **100 kg**.

## The SQL, in simple words

All the SQL is in the [`sql/`](sql/) folder:

- `01_create_workouts_table.sql` – **CREATE TABLE** builds the empty table with its columns.
- `02_insert_example_rows.sql` – **INSERT** adds my 3 workouts.
- `03_questions.sql` – **SELECT** reads the data back to answer my 2 questions.
- `04_allow_site_access.sql` – **CREATE POLICY** lets the website view and add workouts.
- `05_only_owner_can_add.sql` – replaces the "anyone can add" rule, so only my signed-in account can add workouts.
- `06_only_owner_can_delete.sql` – lets only my signed-in account delete workouts.
- `07_only_owner_can_edit.sql` – lets only my signed-in account edit workouts.
- `08_medical_records.sql` – creates the `medical_records` table that only I can change.
- `09_medical_records_public.sql` – lets anyone view my medical records (undone by 10).
- `10_medical_records_private_again.sql` – makes my medical records private again.
- `11_medical_files_bucket.sql` – adds the private `medical-files` bucket and its owner-only rules, and a `file_path` column on `medical_records`.

## Training schedule from a medical PDF (`sql/12_training_plans.sql`)

The **Training schedule** section (signed in only) turns a medical report PDF into a saved 4-week gym schedule.

1. I click **Upload medical PDF**, or pick a PDF that's already in my private `medical-files` bucket under **Or use a PDF already in your bucket** → **Make schedule**.
2. The Edge Function (action `schedule`) downloads the PDF **from the bucket** with my sign-in, copies its text out, and adds my last 30 workouts (and the medical record, if that PDF belongs to one).
3. A free AI model (`meta/muse-ember-1.1:free` first) answers with the schedule as JSON: a summary, 4 weeks of training days with exercises, sets, reps and kg, what to avoid, warning signs, and when to train harder again. The answer is checked and tidied (`parseSchedule` in `supabase/functions/medical-ai/medicalPrompt.ts`), and the AI is asked once more if it's unusable.
4. It's saved in a new private table, **`training_plans`**, and shown as a timetable with a tab per week. I can open the report, print or delete a schedule. Deleting keeps the PDF if a medical record or another schedule still uses it.

`training_plans` columns: `id`, `created_at`, `user_id`, `title`, `source` (which report), `medical_record_id`, `file_path` (the PDF in the bucket), `schedule` (jsonb). Same privacy rule as `medical_records`: only my own rows, only when my account is on the owners list; visitors get no access at all. Tested: the owner sees their schedule, another signed-in user sees 0, and a visitor gets "permission denied".

## Every user has their own private account (`sql/13_every_user_private.sql`)

Anyone can **Create account** on the site (email and password; Supabase sends a confirmation email first). After that, each person has their own private space:

- **workouts** now has a `user_id` column (filled in automatically with the signed-in person). My 7 existing workouts were given to my account.
- One rule per table: a signed-in person can only see, add, edit and delete **their own** rows, in `workouts`, `medical_records` and `training_plans`.
- **Files:** each person has their own folder (named after their user id) in the private `medical-files` bucket and can only upload, open and delete files there.
- **Visitors who aren't signed in see nothing** from the database: the home page shows the sign-in / create account box instead of workouts.
- The `owners` table is no longer used for access (kept, unused).

Tested: my account sees my 7 workouts, 1 schedule and 1 file; a different signed-in account sees 0 of each; a visitor gets "permission denied" for reading or adding; and another account can't write a workout into my account.

## Admin page (`/admin`, `sql/14_admin_overview.sql`)

The site has an admin page at **/admin**. An **Admin** link appears in the menu only for admin accounts.

- **Who is an admin:** accounts on the `owners` list (just me). To add another admin, add their user id to `public.owners` in Supabase.
- **What it shows:** totals (accounts, confirmed emails, new and active this week, workouts, medical records, schedules, files and their size) and a list of accounts with email, join date, last sign-in and **counts** of their workouts, records, schedules and files.
- **What it never shows:** anyone's actual workouts, medical records or files. Those stay private to each account.
- **How it's protected:** the database function `admin_overview()` checks that the caller is on the owners list before it counts anything ("security definer" lets it count across all accounts). Visitors can't call it at all.

Tested: my account gets the totals (1 account, 7 workouts, 1 schedule, 1 file of 0.53 MB); another signed-in account gets "Admins only"; a visitor gets "permission denied".

## Photographer accounts and the members' gallery (`sql/15_photographers.sql`)

- At **Create account** there's a box: **"I'm a photographer"**. When it's ticked, a database trigger adds the new account to the `photographers` list. It only reads that choice once, when the account is created.
- A **Gallery** section (signed-in members only) shows the photos. **Photographers** also get an upload form (JPG, PNG or WEBP, up to 10 MB, with an optional caption) and can **edit the caption or delete their own photos**. Nobody can change anyone else's photos.
- Photos are stored in a new **private bucket, `gallery`**, in a folder per photographer; the table `gallery_photos` keeps one row per photo (`path`, `caption`, who uploaded it, when). Members see them through short-lived links; visitors can't see them at all.
- Photographers are normal members too: they have their own private gym tracker.
- The admin page shows how many photographers and gallery photos there are, and tags photographer accounts.

Tested with two temporary accounts (removed after the test): ticking the box made a photographer and not ticking it didn't; the photographer could add a photo; a normal member could see it but not add, edit or delete photos; a visitor gets "permission denied".

**Email confirmation is off** (Supabase → Authentication → Sign In / Providers → "Confirm email"): new accounts can sign in straight away without clicking an email link.

## Profile page (`/profile`, `sql/16_profiles.sql`)

- Every signed-in person has a **Profile** page (link in the menu): a profile photo, name, email, account type (member / photographer / admin), join date, their totals (exercises, heaviest lift, total volume, medical records, schedules, gallery photos) and BMI.
- They can edit their **name, weight, height and fitness goal**, add/change/remove a **photo**, and **change their password**.
- Saved in the `profiles` table (one row per person); photos go in a private **`avatars`** bucket, in a folder per person. Only the owner can see or change their own profile and photo; visitors get "permission denied".
