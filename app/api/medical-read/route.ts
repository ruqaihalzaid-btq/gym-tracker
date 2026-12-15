// Reads one uploaded medical file from the private "medical-files" bucket and asks
// a free AI model (through OpenRouter) to fill in the record form.
// - PDF: the text is copied out of the PDF here on the server.
// - Photo: the browser reads the text from the photo first (text recognition) and sends it.
// It only returns the filled-in fields: nothing is saved until the owner checks the
// form and clicks Save. Runs only on the server, so the key stays secret.
import { createClient } from "@supabase/supabase-js";
import { extractText, getDocumentProxy } from "unpdf";
import { SUPABASE_KEY, SUPABASE_URL } from "@/lib/supabase";
import {
  READ_FILE_SYSTEM,
  READ_FILE_TASK,
  numbersNotInSource,
  openRouterBody,
  parseReadFields,
} from "@/lib/medicalPrompt";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const BUCKET = "medical-files";
const MAX_TEXT = 30_000; // characters of document text sent to the AI
const json = (body: unknown, status = 200) => Response.json(body, { status });

export async function POST(req: Request) {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) return json({ error: "The AI reader isn't set up yet: OPENROUTER_API_KEY is missing." }, 500);

  // 1. Who is asking? Use their own sign-in, so the storage rules decide which files they can open.
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return json({ error: "Please sign in first." }, 401);

  const db = createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const { data: userData, error: userError } = await db.auth.getUser(token);
  if (userError || !userData.user) return json({ error: "Your sign-in expired. Please sign in again." }, 401);

  // 2. Which file? It must be in the signed-in person's own folder, and they must be able to open it.
  const body = (await req.json().catch(() => ({}))) as { path?: unknown; text?: unknown };
  const path = typeof body.path === "string" ? body.path : "";
  if (!path.startsWith(`${userData.user.id}/`) || path.includes("..")) return json({ error: "Bad file." }, 400);

  const { data: file, error: fileError } = await db.storage.from(BUCKET).download(path);
  if (fileError || !file) {
    console.error(fileError);
    return json({ error: "Couldn't open the file. Try uploading it again." }, 404);
  }

  // 3. Get the document's text.
  let text = "";
  if (path.toLowerCase().endsWith(".pdf") || file.type === "application/pdf") {
    try {
      const pdf = await getDocumentProxy(new Uint8Array(await file.arrayBuffer()));
      text = (await extractText(pdf, { mergePages: true })).text;
    } catch (err) {
      console.error(err);
      return json({ error: "Couldn't read this PDF." }, 400);
    }
  } else {
    text = typeof body.text === "string" ? body.text : "";
  }
  text = text.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, MAX_TEXT);
  if (text.replace(/\s/g, "").length < 30) {
    return json(
      {
        error:
          "Couldn't find readable text in this file. If it's a scanned PDF, upload a clear photo or screenshot of each page instead.",
      },
      422
    );
  }

  // 4. Ask a free AI model (through OpenRouter) to fill in the form from that text.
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
            { role: "system", content: READ_FILE_SYSTEM },
            { role: "user", content: `${READ_FILE_TASK}\n\n<document>\n${text}\n</document>` },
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
          : "The AI couldn't read the file right now. Please try again.";
    return json({ error: msg }, 502);
  }

  const answer: string | undefined = data?.choices?.[0]?.message?.content;
  const fields = answer ? parseReadFields(answer) : null;
  if (!fields) {
    console.error("Unusable AI answer", data?.model, data?.choices?.[0]?.finish_reason, answer?.slice(0, 500));
    return json(
      { error: "The free AI didn't give a usable answer. Try again, or fill in the form yourself." },
      502
    );
  }
  return json({ fields, unmatched: numbersNotInSource(fields.findings, text), model: data?.model });
}
