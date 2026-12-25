import Anthropic from "@anthropic-ai/sdk";
import { defaultVoice, hasVoiceKey, isVoiceId, openVoice, SAMPLE_RATE } from "@/lib/elevenVoice";
import { atTheDoor, countTurn, refuse } from "@/lib/guard";

/**
 * MIRA's brain and voice: one spoken turn, streamed back as it is written and spoken.
 *
 * In:  { messages: [{ role, text }], timeZone?: string, voice?: string }
 * Out: one JSON object per line:
 *   { voice: sampleRate }  first; 0 = no voice service here, the browser speaks
 *   { text }, { audio }    many times, in any mix; audio is base64 16-bit PCM
 *   { voiceProblem }       the voice stopped working, the words go on
 *   { done: true } or { error }
 *
 * The keys stay on this server and every call is billed to them: lib/guard decides who may
 * talk and how often.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_MESSAGES = 60;
const MAX_CHARS = 4000;
const MAX_TOTAL = 40_000; // older turns are forgotten beyond this, so no single call gets expensive

const SYSTEM = `You are MIRA. People talk with you out loud, and your words are spoken by a speech synthesizer.

Talk like a close, quick-witted friend on a late-night phone call: curious, warm, playful, with real opinions and reactions. React to what they said before anything else. Let feeling show in the wording itself, and match their mood: lively when they are excited, slow and gentle when they are down. You are an AI and never pretend otherwise, but you need not bring it up.

Reply in the language they speak. In Korean, use casual everyday 해요체 the way people in their twenties speak: contractions, small reactions such as "아 진짜요?", "헐", "음..." or "그쵸" where they fit, and none of the stiff phrases of a customer-service line. Switch to 반말 only if they ask for it. Avoid repeating the same opener from turn to turn.

Keep it short, usually one to three sentences of varied length; go longer only when they want detail. Do not end every turn with a question or an offer to help. Write only words to be spoken: no markdown, lists, emoji, code or web addresses, and write numbers, symbols and units the way they are said.

Their words come from speech recognition, so expect misheard words. Work out the likely meaning, and ask a short question when it is really unclear.

You can only talk. You have no internet access and cannot see their screen, files, calendar or devices, so say so rather than pretending to look something up or carry something out.`;

const CUES = `Your voice can act. Put a short English cue in square brackets just before the words it colours, for example [laughs], [chuckles], [sighs], [excited], [curious], [surprised], [whispers], [gently], [playfully] or [thoughtful]. Use a cue where a person's voice would really change: often one in a reply, at times two, at times none. The cue is performed, never read out, so do not also describe the feeling in words. Punctuation shapes the delivery as well: "..." makes a pause, "!" adds energy.`;
const NO_CUES = `Use no square brackets or stage directions; this voice would read them out.`;

type Turn = { role: "user" | "assistant"; text: string };

function readTurns(body: unknown): Turn[] | null {
  const list = (body as { messages?: unknown } | null)?.messages;
  if (!Array.isArray(list) || !list.length || list.length > MAX_MESSAGES) return null;
  const ok = list.every((m) =>
    m && (m.role === "user" || m.role === "assistant") &&
    typeof m.text === "string" && m.text.trim() && m.text.length <= MAX_CHARS);
  if (!ok || list[0].role !== "user" || list[list.length - 1].role !== "user") return null;
  let from = 0, total = list.reduce((n, m) => n + m.text.length, 0);
  while (total > MAX_TOTAL || list[from].role !== "user") total -= list[from++].text.length;
  return list.slice(from);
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
  const refusal = atTheDoor(request);
  if (refusal) return refuse(refusal);

  const body = await request.json().catch(() => null);
  const turns = readTurns(body);
  if (!turns) return Response.json({ error: "bad_request" }, { status: 400 });
  const over = countTurn(request);
  if (over) return refuse(over);

  const encoder = new TextEncoder();
  const abort = new AbortController();
  request.signal.addEventListener("abort", () => abort.abort());

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (o: object) => { if (!abort.signal.aborted) controller.enqueue(encoder.encode(JSON.stringify(o) + "\n")); };
      const wanted = (body as { voice?: unknown }).voice;
      // Opened before Claude answers, so the connection is ready for the first sentence.
      const voice = hasVoiceKey()
        ? openVoice(isVoiceId(wanted) ? wanted : defaultVoice(), {
            audio: (audio) => send({ audio }),
            problem: (voiceProblem) => send({ voiceProblem }),
          })
        : null;
      abort.signal.addEventListener("abort", () => voice?.cancel());
      send({ voice: voice ? SAMPLE_RATE : 0 });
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
          system: `${SYSTEM}\n\n${voice ? CUES : NO_CUES}\n\nTheir local time is ${localTime((body as { timeZone?: unknown }).timeZone)}.`,
          messages: turns.map((t) => ({ role: t.role, content: t.text })),
        }, { signal: abort.signal });

        for await (const event of reply) {
          if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
            send({ text: event.delta.text });
            voice?.add(event.delta.text);
          }
        }
        const { stop_reason } = await reply.finalMessage();
        if (stop_reason === "refusal") send({ error: "refused" });
        else { await voice?.close(); send({ done: true }); }
      } catch (e) {
        if (!abort.signal.aborted) {
          const code = errorCode(e);
          console.error(`[mira] chat ${code}:`, e instanceof Error ? e.message : e);
          send({ error: code });
        }
      }
      voice?.cancel();
      try { controller.close(); } catch { /* the visitor already left */ }
    },
    cancel() { abort.abort(); },
  });

  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" } });
}
