// Makes a 4-week training plan from one of the owner's medical records and their
// recent workouts, using a free AI model through OpenRouter. If the record has a PDF
// attached, the full text of the PDF is used too. Runs only on the server.
import { createClient } from "@supabase/supabase-js";
import { extractText, getDocumentProxy } from "unpdf";
import { SUPABASE_KEY, SUPABASE_URL } from "@/lib/supabase";
import {
  TRAINING_SYSTEM,
  TRAINING_TASK,
  formatRecords,
  formatWorkouts,
  openRouterBody,
  type Rec,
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
  if (!apiKey) return json({ error: "The training plan isn't set up yet: OPENROUTER_API_KEY is missing." }, 500);

  // 1. Who is asking? Their own sign-in decides which records and files they can read.
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return json({ error: "Please sign in first." }, 401);

  const db = createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const { data: userData, error: userError } = await db.auth.getUser(token);
  if (userError || !userData.user) return json({ error: "Your sign-in expired. Please sign in again." }, 401);

  // 2. The record, its PDF text (if any) and the last 30 workouts.
  const body = (await req.json().catch(() => ({}))) as { recordId?: unknown };
  const recordId = Number(body.recordId);
  if (!Number.isInteger(recordId)) return json({ error: "Bad record." }, 400);

  const { data: record, error: recError } = await db
    .from("medical_records")
    .select("id, record_date, kind, title, doctor, findings, recommendations, follow_up_date, file_path")
    .eq("id", recordId)
    .maybeSingle();
  if (recError) {
    console.error(recError);
    return json({ error: "Couldn't read this record." }, 500);
  }
  if (!record) return json({ error: "Record not found." }, 404);

  let pdfText = "";
  if (record.file_path?.toLowerCase().endsWith(".pdf")) {
    const { data: file } = await db.storage.from(BUCKET).download(record.file_path);
    if (file) {
      try {
        const pdf = await getDocumentProxy(new Uint8Array(await file.arrayBuffer()));
        pdfText = (await extractText(pdf, { mergePages: true })).text;
        pdfText = pdfText.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, MAX_TEXT);
      } catch (err) {
        console.error(err); // the saved findings are still enough to make a plan
      }
    }
  }

  const { data: workouts } = await db
    .from("workouts")
    .select("workout_date, exercise, sets, reps, weight_kg")
    .order("workout_date", { ascending: false })
    .order("id", { ascending: false })
    .limit(30);

  // 3. Ask the free AI model.
  const today = new Date().toISOString().slice(0, 10);
  const userMessage = [
    TRAINING_TASK.replace("{TODAY}", today),
    `<record>\n${formatRecords([record as Rec])}\n</record>`,
    pdfText ? `<document>\n${pdfText}\n</document>` : "",
    `<workouts>\n${formatWorkouts((workouts ?? []) as WorkoutLite[])}\n</workouts>`,
  ]
    .filter(Boolean)
    .join("\n\n");

  let res: Response;
  try {
    res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "X-Title": "IronLog",
      },
      body: JSON.stringify(
        openRouterBody(
          [
            { role: "system", content: TRAINING_SYSTEM },
            { role: "user", content: userMessage },
          ],
          12000
        )
      ),
      signal: AbortSignal.timeout(280_000),
    });
  } catch (err) {
    console.error(err);
    return json({ error: "The free AI took too long to answer. Please try again in a minute." }, 504);
  }

  const data = await res.json().catch(() => null);
  if (!res.ok) {
    console.error("OpenRouter error", res.status, data);
    const msg =
      res.status === 401
        ? "The OpenRouter key was rejected. Check OPENROUTER_API_KEY."
        : res.status === 429 || res.status === 503
          ? "The free AI models are busy right now. Please wait a minute and try again."
          : "The AI couldn't make a plan right now. Please try again.";
    return json({ error: msg }, 502);
  }

  const choice = data?.choices?.[0];
  const text: string | undefined = choice?.message?.content;
  if (!text?.trim()) {
    console.error("Empty AI answer", data?.model, choice?.finish_reason);
    return json({ error: "The free AI didn't give an answer. Please try again." }, 502);
  }
  return json({ text: text.trim(), truncated: choice?.finish_reason === "length", model: data?.model });
}
