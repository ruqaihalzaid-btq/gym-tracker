// Reads the signed-in owner's medical records and asks a free AI model (through
// OpenRouter) for a plain-language summary. Runs only on the server, so the
// OpenRouter key never reaches the browser.
import { createClient } from "@supabase/supabase-js";
import { SUPABASE_KEY, SUPABASE_URL } from "@/lib/supabase";
import { EXPLAIN_TASK, SUMMARY_TASK, SYSTEM, formatRecords, openRouterBody, type Rec } from "@/lib/medicalPrompt";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const json = (body: unknown, status = 200) => Response.json(body, { status });

export async function POST(req: Request) {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) return json({ error: "The AI summary isn't set up yet: OPENROUTER_API_KEY is missing." }, 500);

  // 1. Who is asking? Use the visitor's own sign-in, so the database's rules decide
  //    what they can read (only the owner can read medical records).
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return json({ error: "Please sign in first." }, 401);

  const db = createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const { data: userData, error: userError } = await db.auth.getUser(token);
  if (userError || !userData.user) return json({ error: "Your sign-in expired. Please sign in again." }, 401);

  // 2. Which records? All of them, or one ("Explain").
  const body = (await req.json().catch(() => ({}))) as { recordId?: unknown };
  const recordId = body.recordId == null ? null : Number(body.recordId);
  if (recordId !== null && !Number.isInteger(recordId)) return json({ error: "Bad record." }, 400);

  let query = db
    .from("medical_records")
    .select("id, record_date, kind, title, doctor, findings, recommendations, follow_up_date")
    .order("record_date", { ascending: true });
  if (recordId !== null) query = query.eq("id", recordId);
  const { data: records, error: dbError } = await query;
  if (dbError) {
    console.error(dbError);
    return json({ error: "Couldn't read your records." }, 500);
  }
  if (!records?.length) {
    return json({ error: recordId !== null ? "Record not found." : "Add a medical record first." }, 404);
  }

  // 3. Ask a free AI model through OpenRouter.
  const today = new Date().toISOString().slice(0, 10);
  const task = (recordId !== null ? EXPLAIN_TASK : SUMMARY_TASK).replace("{TODAY}", today);
  const userMessage = `${task}\n\n<records>\n${formatRecords(records as Rec[])}\n</records>`;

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
            { role: "system", content: SYSTEM },
            { role: "user", content: userMessage },
          ],
          12000
        )
      ),
      signal: AbortSignal.timeout(280_000),
    });
  } catch (err) {
    console.error(err);
    return json({ error: "The AI took too long to answer. Please try again." }, 504);
  }

  const data = await res.json().catch(() => null);
  if (!res.ok) {
    console.error("OpenRouter error", res.status, data);
    const msg =
      res.status === 401
        ? "The OpenRouter key was rejected. Check OPENROUTER_API_KEY."
        : res.status === 402
          ? "Your OpenRouter account is out of credits."
          : res.status === 429 || res.status === 503
            ? "The free AI models are busy right now. Please wait a minute and try again."
            : "The AI couldn't answer right now. Please try again.";
    return json({ error: msg }, 502);
  }

  const choice = data?.choices?.[0];
  const text: string | undefined = choice?.message?.content;
  if (!text?.trim()) {
    console.error("Empty OpenRouter answer", choice?.finish_reason, data);
    return json({ error: "The AI didn't give an answer. Please try again." }, 502);
  }
  return json({ text: text.trim(), truncated: choice?.finish_reason === "length", model: data?.model });
}
