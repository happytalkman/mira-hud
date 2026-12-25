import Anthropic from "@anthropic-ai/sdk";

/**
 * MIRA's brain: one spoken turn, streamed back as it is written.
 *
 * In:  { messages: [{ role, text }], timeZone?: string }
 * Out: one JSON object per line - { text } many times, then { done: true } or { error }.
 *
 * The API key stays on this server. Every call is billed to it, so put your own login and
 * rate limit in front of this route before you deploy it publicly.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_MESSAGES = 60;
const MAX_CHARS = 4000;

const SYSTEM = `You are MIRA, a voice assistant. The person talks to you out loud, and your reply is read aloud by a speech synthesizer.

Reply in the language the person speaks. Sound like someone in a conversation: warm, direct and brief. One to three sentences suit most replies; go longer only when they ask for detail. Write plain spoken sentences with no markdown, lists, emoji, code or web addresses, and write symbols and units the way they are said.

Their words come from speech recognition, so expect misheard words. Work out the likely meaning, and ask a short question when it is really unclear.

You can only talk. You have no internet access and cannot see their screen, files, calendar or devices, so say so rather than pretending to look something up or carry something out.`;

type Turn = { role: "user" | "assistant"; text: string };

function readTurns(body: unknown): Turn[] | null {
  const list = (body as { messages?: unknown } | null)?.messages;
  if (!Array.isArray(list) || !list.length || list.length > MAX_MESSAGES) return null;
  const ok = list.every((m) =>
    m && (m.role === "user" || m.role === "assistant") &&
    typeof m.text === "string" && m.text.trim() && m.text.length <= MAX_CHARS);
  return ok && list[0].role === "user" && list[list.length - 1].role === "user" ? list : null;
}

function localTime(zone: unknown) {
  const options = { dateStyle: "full", timeStyle: "short" } as const;
  try {
    return new Intl.DateTimeFormat("en-US", { ...options, timeZone: String(zone) }).format(new Date()) + ` (${zone})`;
  } catch {
    return new Intl.DateTimeFormat("en-US", { ...options, timeZone: "UTC" }).format(new Date()) + " (UTC)";
  }
}

function errorCode(e: unknown) {
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) return "bad_key";
  if (e instanceof Anthropic.RateLimitError) return "busy";
  if (e instanceof Anthropic.APIConnectionError) return "offline";
  if (e instanceof Anthropic.APIError) return e.status === 529 ? "busy" : "failed";
  // The SDK raises a plain error when it finds no credentials at all.
  return process.env.ANTHROPIC_API_KEY ? "failed" : "no_key";
}

export async function POST(request: Request) {
  // Other websites must not be able to spend this key through a visitor's browser.
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return Response.json({ error: "forbidden" }, { status: 403 });

  const body = await request.json().catch(() => null);
  const turns = readTurns(body);
  if (!turns) return Response.json({ error: "bad_request" }, { status: 400 });

  const encoder = new TextEncoder();
  const abort = new AbortController();
  request.signal.addEventListener("abort", () => abort.abort());

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (o: object) => { if (!abort.signal.aborted) controller.enqueue(encoder.encode(JSON.stringify(o) + "\n")); };
      try {
        const client = new Anthropic();
        const reply = client.beta.messages.stream({
          model: "claude-opus-5-6",
          max_tokens: 8000,
          // Low effort: in a spoken conversation the wait before the first word matters most.
          output_config: { effort: "low" },
          // If a safety check declines by mistake, another model answers within the same call.
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
          system: `${SYSTEM}\n\nTheir local time is ${localTime((body as { timeZone?: unknown }).timeZone)}.`,
          messages: turns.map((t) => ({ role: t.role, content: t.text })),
        }, { signal: abort.signal });

        for await (const event of reply) {
          if (event.type === "content_block_delta" && event.delta.type === "text_delta") send({ text: event.delta.text });
        }
        const { stop_reason } = await reply.finalMessage();
        send(stop_reason === "refusal" ? { error: "refused" } : { done: true });
      } catch (e) {
        if (!abort.signal.aborted) {
          const code = errorCode(e);
          console.error(`[mira] chat ${code}:`, e instanceof Error ? e.message : e);
          send({ error: code });
        }
      }
      try { controller.close(); } catch { /* the visitor already left */ }
    },
    cancel() { abort.abort(); },
  });

  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" } });
}
