// Turns a medical report PDF into a 4-week training schedule and SAVES it in the
// private training_plans table. The PDF is uploaded by the browser to the private
// medical-files bucket first; this route reads its text, asks a free AI model
// (through OpenRouter) and stores the schedule with the owner's own sign-in.
import { createClient } from "@supabase/supabase-js";
import { extractText, getDocumentProxy } from "unpdf";
import { SUPABASE_KEY, SUPABASE_URL } from "@/lib/supabase";
import {
  SCHEDULE_SYSTEM,
  SCHEDULE_TASK,
  formatRecords,
  formatWorkouts,
  openRouterBody,
  parseSchedule,
  type Rec,
  type Schedule,
  type WorkoutLite,
} from "@/lib/medicalPrompt";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const BUCKET = "medical-files";
const MAX_TEXT = 30_000;
const json = (body: unknown, status = 200) => Response.json(body, { status });

export async function POST(req: Request) {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) return json({ error: "The training schedule isn't set up yet: OPENROUTER_API_KEY is missing." }, 500);

  // 1. Who is asking? Their own sign-in decides what they can read and save.
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return json({ error: "Please sign in first." }, 401);
  const db = createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const { data: userData, error: userError } = await db.auth.getUser(token);
  if (userError || !userData.user) return json({ error: "Your sign-in expired. Please sign in again." }, 401);
  const userId = userData.user.id;

  // 2. What to read: a PDF that was just uploaded, or a saved medical record.
  const body = (await req.json().catch(() => ({}))) as { path?: unknown; recordId?: unknown; name?: unknown };
  let path = typeof body.path === "string" ? body.path : "";
  const recordId = body.recordId == null ? null : Number(body.recordId);
  let record: Rec | null = null;

  if (recordId != null) {
    if (!Number.isInteger(recordId)) return json({ error: "Bad record." }, 400);
    const { data } = await db
      .from("medical_records")
      .select("id, record_date, kind, title, doctor, findings, recommendations, follow_up_date, file_path")
      .eq("id", recordId)
      .maybeSingle();
    if (!data) return json({ error: "Record not found." }, 404);
    record = data as Rec;
    path = (data as { file_path?: string | null }).file_path ?? "";
  }
  if (path && (!path.startsWith(`${userId}/`) || path.includes(".."))) return json({ error: "Bad file." }, 400);

  // A PDF picked from the bucket may belong to a saved medical record: use that record too.
  if (path && !record) {
    const { data } = await db
      .from("medical_records")
      .select("id, record_date, kind, title, doctor, findings, recommendations, follow_up_date")
      .eq("file_path", path)
      .limit(1)
      .maybeSingle();
    if (data) record = data as Rec;
  }
  if (!path && !record) return json({ error: "Please choose a PDF medical report." }, 400);

  let pdfText = "";
  if (path) {
    if (!path.toLowerCase().endsWith(".pdf")) {
      if (!record) return json({ error: "Please upload a PDF. For a photo, save it as a medical record first." }, 400);
    } else {
      const { data: file, error } = await db.storage.from(BUCKET).download(path);
      if (error || !file) return json({ error: "Couldn't open the uploaded file." }, 404);
      try {
        const pdf = await getDocumentProxy(new Uint8Array(await file.arrayBuffer()));
        pdfText = (await extractText(pdf, { mergePages: true })).text;
        pdfText = pdfText.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, MAX_TEXT);
      } catch (err) {
        console.error(err);
        return json({ error: "Couldn't read this PDF. Is it a real, unlocked PDF?" }, 422);
      }
    }
  }
  if (!record && pdfText.replace(/\s/g, "").length < 30) {
    return json(
      { error: "This PDF has no readable text (it may be a scanned picture). Save it as a medical record from a photo instead." },
      422
    );
  }

  const { data: workouts } = await db
    .from("workouts")
    .select("workout_date, exercise, sets, reps, weight_kg")
    .order("workout_date", { ascending: false })
    .order("id", { ascending: false })
    .limit(30);

  // 3. Ask the free AI model for the schedule (one retry if the answer isn't usable).
  const today = new Date().toISOString().slice(0, 10);
  const userMessage = [
    SCHEDULE_TASK.replace("{TODAY}", today),
    record ? `<record>\n${formatRecords([record])}\n</record>` : "",
    pdfText ? `<document>\n${pdfText}\n</document>` : "",
    `<workouts>\n${formatWorkouts((workouts ?? []) as WorkoutLite[])}\n</workouts>`,
  ]
    .filter(Boolean)
    .join("\n\n");

  let schedule: Schedule | null = null;
  let model: string | undefined;
  for (let attempt = 0; attempt < 2 && !schedule; attempt++) {
    let res: Response;
    try {
      res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", "X-Title": "IronLog" },
        body: JSON.stringify(
          openRouterBody(
            [
              { role: "system", content: SCHEDULE_SYSTEM },
              { role: "user", content: userMessage },
            ],
            16000
          )
        ),
        signal: AbortSignal.timeout(attempt === 0 ? 180_000 : 100_000),
      });
    } catch (err) {
      console.error(err);
      continue;
    }
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      console.error("OpenRouter error", res.status, data);
      if (res.status === 401) return json({ error: "The OpenRouter key was rejected. Check OPENROUTER_API_KEY." }, 502);
      if (res.status === 429 || res.status === 503)
        return json({ error: "The free AI models are busy right now. Please wait a minute and try again." }, 502);
      continue;
    }
    model = data?.model;
    schedule = parseSchedule(data?.choices?.[0]?.message?.content ?? "");
  }
  if (!schedule) return json({ error: "The free AI couldn't make a schedule this time. Please try again." }, 502);

  // 4. Save it (the database rule makes sure it's saved as mine).
  const name = typeof body.name === "string" ? body.name.slice(0, 200) : "";
  const { data: saved, error: saveError } = await db
    .from("training_plans")
    .insert({
      title: schedule.title.slice(0, 120),
      source: record ? `${record.title} (${record.record_date})`.slice(0, 300) : name || "Uploaded PDF",
      medical_record_id: record?.id ?? null,
      file_path: path || null,
      schedule,
    })
    .select()
    .single();
  if (saveError || !saved) {
    console.error(saveError);
    return json({ error: "Made the schedule but couldn't save it. Is this account on the owners list?" }, 500);
  }
  return json({ plan: saved, model });
}
