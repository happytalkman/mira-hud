import { enter, refuse } from "@/lib/guard";

/** Trades the password (MIRA_PASSWORD) for a cookie that /api/chat and /api/voices accept. */
export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const answer = enter(request, body?.password);
  if ("error" in answer) return refuse(answer);
  return Response.json({ ok: true }, { headers: { "Set-Cookie": answer.cookie, "Cache-Control": "no-store" } });
}
