import { supabase } from "./supabase";

/**
 * Calls the Supabase Edge Function "medical-ai", which does all the AI work.
 * The OpenRouter key lives only in Supabase (a function secret), never in Vercel or the browser.
 * supabase.functions.invoke sends the signed-in person's token automatically.
 */
export async function callAi<T extends object>(body: Record<string, unknown>): Promise<T & { error?: string }> {
  const { data: s } = await supabase.auth.getSession();
  if (!s.session) return { error: "Please sign in again." } as T & { error?: string };
  const { data, error } = await supabase.functions.invoke("medical-ai", { body });
  if (!error) return data as T;
  let message = "Couldn't reach the AI. Check your connection and try again.";
  const res = (error as { context?: unknown }).context;
  if (res instanceof Response) {
    const j = await res.json().catch(() => null);
    if (j?.error) message = j.error;
  }
  return { error: message } as T & { error?: string };
}
