// Supabase Edge Function "medical-ai": every AI feature of the site runs here.
// The OpenRouter key is a Supabase secret (OPENROUTER_API_KEY): it is never stored
// in Vercel, in the code or in the browser.
//
// The browser calls it with supabase.functions.invoke("medical-ai", { body: { action, ... } }),
// which sends the signed-in person's token. Everything below reads the database and the
// private "medical-files" bucket WITH THAT TOKEN, so the normal privacy rules apply:
// only the owner can read their own records and files.
//
// Actions:
//   read      { path, text? }        fill in the record form from a file in the bucket
//   summary   {}                     plain-language summary of all records
//   explain   { recordId }           explain one record
//   plan      { recordId }           4-week training plan as text
//   schedule  { path?, recordId?, name? }  4-week schedule as JSON, saved in training_plans
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import { extractText, getDocumentProxy } from "npm:unpdf@3";
import {
  EXPLAIN_TASK,
  READ_FILE_SYSTEM,
  READ_FILE_TASK,
  SCHEDULE_SYSTEM,
  SCHEDULE_TASK,
  SUMMARY_TASK,
  SYSTEM,
  TRAINING_SYSTEM,
  TRAINING_TASK,
  formatRecords,
  formatWorkouts,
  numbersNotInSource,
  openRouterBody,
  parseReadFields,
  parseSchedule,
  type Rec,
  type Schedule,
  type WorkoutLite,
} from "./medicalPrompt.ts";

const BUCKET = "medical-files";
const MAX_TEXT = 30_000; // characters of document text sent to the AI
const RECORD_COLUMNS = "id, record_date, kind, title, doctor, findings, recommendations, follow_up_date";
// The publishable key is public by design; the function's own anon key is used when present.
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "https://irmkmrrlrxblndtdeukb.supabase.co";
const SUPABASE_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "sb_publishable_O7F3XJn9MNPPz27G0d5GxQ_vLnLg6IA";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

class Fail extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Use POST." }, 405);
  try {
    return await handle(req);
  } catch (err) {
    if (err instanceof Fail) return json({ error: err.message }, err.status);
    console.error(err);
    return json({ error: "Something went wrong. Please try again." }, 500);
  }
});

async function handle(req: Request) {
  const apiKey = Deno.env.get("OPENROUTER_API_KEY");
  if (!apiKey) throw new Fail(500, "The AI isn't set up yet: add OPENROUTER_API_KEY to the Supabase Edge Function secrets.");

  // 1. Who is asking? Their own sign-in decides what they can read and save.
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token || token === SUPABASE_KEY) throw new Fail(401, "Please sign in first.");
  const db = createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const { data: userData, error: userError } = await db.auth.getUser(token);
  if (userError || !userData.user) throw new Fail(401, "Your sign-in expired. Please sign in again.");
  const userId = userData.user.id;

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const ctx = { db, userId, apiKey, body };
  switch (body.action) {
    case "read":
      return json(await readFile(ctx));
    case "summary":
    case "explain":
      return json(await summary(ctx, body.action === "explain"));
    case "plan":
      return json(await plan(ctx));
    case "schedule":
      return json(await schedule(ctx));
    default:
      throw new Fail(400, "Unknown action.");
  }
}

type Ctx = { db: SupabaseClient; userId: string; apiKey: string; body: Record<string, unknown> };

// ---- helpers ----

function checkPath(path: unknown, userId: string): string {
  if (typeof path !== "string" || !path.startsWith(`${userId}/`) || path.includes("..")) throw new Fail(400, "Bad file.");
  return path;
}

function recordIdOf(v: unknown): number {
  const id = Number(v);
  if (!Number.isInteger(id)) throw new Fail(400, "Bad record.");
  return id;
}

async function getRecord(db: SupabaseClient, id: number): Promise<Rec & { file_path?: string | null }> {
  const { data, error } = await db.from("medical_records").select(`${RECORD_COLUMNS}, file_path`).eq("id", id).maybeSingle();
  if (error) {
    console.error(error);
    throw new Fail(500, "Couldn't read this record.");
  }
  if (!data) throw new Fail(404, "Record not found.");
  return data as Rec & { file_path?: string | null };
}

/** Downloads a file from the private bucket (with the person's own sign-in) and copies the text out of a PDF. */
async function pdfTextFromBucket(db: SupabaseClient, path: string): Promise<string> {
  const { data: file, error } = await db.storage.from(BUCKET).download(path);
  if (error || !file) {
    console.error(error);
    throw new Fail(404, "Couldn't open the file in your bucket. Try uploading it again.");
  }
  try {
    const pdf = await getDocumentProxy(new Uint8Array(await file.arrayBuffer()));
    return tidy((await extractText(pdf, { mergePages: true })).text);
  } catch (err) {
    console.error(err);
    throw new Fail(422, "Couldn't read this PDF. Is it a real, unlocked PDF?");
  }
}

const tidy = (t: string) => t.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, MAX_TEXT);
const hasText = (t: string) => t.replace(/\s/g, "").length >= 30;

async function recentWorkouts(db: SupabaseClient) {
  const { data } = await db
    .from("workouts")
    .select("workout_date, exercise, sets, reps, weight_kg")
    .order("workout_date", { ascending: false })
    .order("id", { ascending: false })
    .limit(30);
  return formatWorkouts((data ?? []) as WorkoutLite[]);
}

/** Asks the free models through OpenRouter. Edge Functions get about 150 seconds, so keep it under that. */
async function askAi(apiKey: string, system: string, user: string, maxTokens: number, timeoutMs = 130_000) {
  let res: Response;
  try {
    res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", "X-Title": "IronLog" },
      body: JSON.stringify(
        openRouterBody(
          [
            { role: "system", content: system },
            { role: "user", content: user },
          ],
          maxTokens
        )
      ),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    console.error(err);
    throw new Fail(504, "The free AI took too long to answer. Please try again in a minute.");
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    console.error("OpenRouter error", res.status, JSON.stringify(data)?.slice(0, 500));
    if (res.status === 401) throw new Fail(502, "The OpenRouter key was rejected. Check the OPENROUTER_API_KEY secret in Supabase.");
    if (res.status === 402) throw new Fail(502, "OpenRouter says the account needs credits for this request.");
    if (res.status === 429 || res.status === 503)
      throw new Fail(502, "The free AI models are busy right now. Please wait a minute and try again.");
    throw new Fail(502, "The AI couldn't answer right now. Please try again.");
  }
  const choice = data?.choices?.[0];
  return {
    text: (choice?.message?.content ?? "") as string,
    truncated: choice?.finish_reason === "length",
    model: data?.model as string | undefined,
  };
}

const today = () => new Date().toISOString().slice(0, 10);

// ---- actions ----

async function readFile({ db, userId, apiKey, body }: Ctx) {
  const path = checkPath(body.path, userId);
  const text = path.toLowerCase().endsWith(".pdf")
    ? await pdfTextFromBucket(db, path)
    : tidy(typeof body.text === "string" ? body.text : ""); // photos: the browser reads the text first
  if (!hasText(text)) {
    throw new Fail(
      422,
      "Couldn't find readable text in this file. If it's a scanned PDF, upload a clear photo or screenshot of each page instead."
    );
  }
  const ai = await askAi(apiKey, READ_FILE_SYSTEM, `${READ_FILE_TASK}\n\n<document>\n${text}\n</document>`, 12000);
  const fields = parseReadFields(ai.text);
  if (!fields) throw new Fail(502, "The free AI didn't give a usable answer. Try again, or fill in the form yourself.");
  return { fields, unmatched: numbersNotInSource(fields.findings, text), model: ai.model };
}

async function summary({ db, apiKey, body }: Ctx, one: boolean) {
  let query = db.from("medical_records").select(RECORD_COLUMNS).order("record_date", { ascending: true });
  if (one) query = query.eq("id", recordIdOf(body.recordId));
  const { data: records, error } = await query;
  if (error) {
    console.error(error);
    throw new Fail(500, "Couldn't read your records.");
  }
  if (!records?.length) throw new Fail(404, one ? "Record not found." : "Add a medical record first.");
  const task = (one ? EXPLAIN_TASK : SUMMARY_TASK).replace("{TODAY}", today());
  const ai = await askAi(apiKey, SYSTEM, `${task}\n\n<records>\n${formatRecords(records as Rec[])}\n</records>`, 12000);
  if (!ai.text.trim()) throw new Fail(502, "The AI didn't give an answer. Please try again.");
  return { text: ai.text.trim(), truncated: ai.truncated, model: ai.model };
}

async function plan({ db, apiKey, body }: Ctx) {
  const record = await getRecord(db, recordIdOf(body.recordId));
  const pdfText = record.file_path?.toLowerCase().endsWith(".pdf")
    ? await pdfTextFromBucket(db, record.file_path).catch(() => "") // the saved findings are still enough
    : "";
  const user = [
    TRAINING_TASK.replace("{TODAY}", today()),
    `<record>\n${formatRecords([record])}\n</record>`,
    pdfText ? `<document>\n${pdfText}\n</document>` : "",
    `<workouts>\n${await recentWorkouts(db)}\n</workouts>`,
  ]
    .filter(Boolean)
    .join("\n\n");
  const ai = await askAi(apiKey, TRAINING_SYSTEM, user, 12000);
  if (!ai.text.trim()) throw new Fail(502, "The free AI didn't give an answer. Please try again.");
  return { text: ai.text.trim(), truncated: ai.truncated, model: ai.model };
}

async function schedule({ db, userId, apiKey, body }: Ctx) {
  // What to read: a PDF in the bucket, or a saved medical record (and its PDF).
  let record: (Rec & { file_path?: string | null }) | null = null;
  let path = "";
  if (body.recordId != null) {
    record = await getRecord(db, recordIdOf(body.recordId));
    path = record.file_path ?? "";
  } else {
    path = checkPath(body.path, userId);
    if (!path.toLowerCase().endsWith(".pdf")) throw new Fail(400, "Please choose a PDF medical report.");
    // A PDF from the bucket may belong to a saved medical record: use that record too.
    const { data } = await db.from("medical_records").select(RECORD_COLUMNS).eq("file_path", path).limit(1).maybeSingle();
    if (data) record = data as Rec;
  }

  const pdfText = path.toLowerCase().endsWith(".pdf") ? await pdfTextFromBucket(db, path) : "";
  if (!record && !hasText(pdfText)) {
    throw new Fail(
      422,
      "This PDF has no readable text (it may be a scanned picture). Save it as a medical record from a photo instead."
    );
  }

  const user = [
    SCHEDULE_TASK.replace("{TODAY}", today()),
    record ? `<record>\n${formatRecords([record])}\n</record>` : "",
    pdfText ? `<document>\n${pdfText}\n</document>` : "",
    `<workouts>\n${await recentWorkouts(db)}\n</workouts>`,
  ]
    .filter(Boolean)
    .join("\n\n");

  // One retry if the answer isn't a usable schedule, while there is time left.
  const started = Date.now();
  let result: Schedule | null = null;
  let model: string | undefined;
  for (let attempt = 0; attempt < 2 && !result; attempt++) {
    const left = 140_000 - (Date.now() - started);
    if (left < 20_000) break;
    const ai = await askAi(apiKey, SCHEDULE_SYSTEM, user, 16000, left);
    model = ai.model;
    result = parseSchedule(ai.text);
  }
  if (!result) throw new Fail(502, "The free AI couldn't make a schedule this time. Please try again.");

  // Save it (the database rule makes sure it's saved as mine).
  const name = typeof body.name === "string" ? body.name.slice(0, 200) : "";
  const { data: saved, error } = await db
    .from("training_plans")
    .insert({
      title: result.title.slice(0, 120),
      source: record ? `${record.title} (${record.record_date})`.slice(0, 300) : name || "Uploaded PDF",
      medical_record_id: record?.id ?? null,
      file_path: path || null,
      schedule: result,
    })
    .select()
    .single();
  if (error || !saved) {
    console.error(error);
    throw new Fail(500, "Made the schedule but couldn't save it. Is this account on the owners list?");
  }
  return { plan: saved, model };
}
