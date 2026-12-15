// Reads one uploaded medical file (PDF or photo) from the private "medical-files"
// bucket and asks Claude Haiku 5.5 (through OpenRouter) to fill in the record form.
// It only returns the filled-in fields: nothing is saved until the owner checks
// the form and clicks Save. Runs only on the server, so the key stays secret.
import { createClient } from "@supabase/supabase-js";
import { SUPABASE_KEY, SUPABASE_URL } from "@/lib/supabase";
import { MODEL, READ_FILE_SYSTEM, READ_FILE_TASK, parseReadFields } from "@/lib/medicalPrompt";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

const BUCKET = "medical-files";
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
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

  // 2. Which file? It must be in the signed-in person's own folder.
  const body = (await req.json().catch(() => ({}))) as { path?: unknown };
  const path = typeof body.path === "string" ? body.path : "";
  if (!path.startsWith(`${userData.user.id}/`) || path.includes("..")) return json({ error: "Bad file." }, 400);

  const { data: file, error: fileError } = await db.storage.from(BUCKET).download(path);
  if (fileError || !file) {
    console.error(fileError);
    return json({ error: "Couldn't open the file. Try uploading it again." }, 404);
  }

  const type = file.type || (path.toLowerCase().endsWith(".pdf") ? "application/pdf" : "");
  const base64 = Buffer.from(await file.arrayBuffer()).toString("base64");
  const fileName = path.split("/").pop() || "report";

  let filePart;
  if (type === "application/pdf") {
    filePart = { type: "file", file: { filename: fileName, file_data: `data:application/pdf;base64,${base64}` } };
  } else if (IMAGE_TYPES.includes(type)) {
    filePart = { type: "image_url", image_url: { url: `data:${type};base64,${base64}` } };
  } else {
    return json({ error: "Please upload a PDF, JPG, PNG or WEBP file." }, 400);
  }

  // 3. Ask Claude Haiku 5.5 through OpenRouter to read it.
  let res: Response;
  try {
    res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "X-Title": "IronLog",
      },
      body: JSON.stringify({
        model: MODEL,
        max_tokens: 8000,
        messages: [
          { role: "system", content: READ_FILE_SYSTEM },
          { role: "user", content: [filePart, { type: "text", text: READ_FILE_TASK }] },
        ],
      }),
      signal: AbortSignal.timeout(110_000),
    });
  } catch (err) {
    console.error(err);
    return json({ error: "The AI took too long to read the file. Please try again." }, 504);
  }

  const data = await res.json().catch(() => null);
  if (!res.ok) {
    console.error("OpenRouter error", res.status, data);
    const msg =
      res.status === 401
        ? "The OpenRouter key was rejected. Check OPENROUTER_API_KEY."
        : res.status === 402
          ? "Your OpenRouter account is out of credits."
          : res.status === 413
            ? "That file is too big for the AI to read. Try a smaller file or a photo of one page."
            : res.status === 429
              ? "Too many requests right now. Please wait a moment and try again."
              : "The AI couldn't read the file right now. Please try again.";
    return json({ error: msg }, 502);
  }

  const text: string | undefined = data?.choices?.[0]?.message?.content;
  const fields = text ? parseReadFields(text) : null;
  if (!fields) {
    console.error("Unusable AI answer", data?.choices?.[0]?.finish_reason, text?.slice(0, 500));
    return json({ error: "The AI couldn't make sense of this file. You can still fill in the form yourself." }, 502);
  }
  return json({ fields, model: MODEL });
}
