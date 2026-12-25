import "server-only";

/**
 * MIRA's expressive voice: ElevenLabs over the Text to Dialogue WebSocket.
 * One connection speaks one whole reply, so tone and emotion carry from sentence to sentence.
 * Docs: https://elevenlabs.io/docs/eleven-api/guides/how-to/websockets/realtime-tdd
 */

const HOST = process.env.ELEVENLABS_BASE_URL || "https://api.elevenlabs.io";
const MODEL = process.env.ELEVENLABS_MODEL || "eleven_v4_turbo";
export const SAMPLE_RATE = 24000;

/** Jessica: a stock voice that every plan may use. */
const STOCK_VOICE = "cgSgspJ2msm6clMCkdW9";
export const defaultVoice = () => process.env.ELEVENLABS_VOICE_ID || STOCK_VOICE;
export const hasVoiceKey = () => Boolean(process.env.ELEVENLABS_API_KEY);
export const isVoiceId = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9]{10,40}$/.test(v);

export type VoiceProblem = "voice_key" | "voice_quota" | "voice_plan" | "voice_failed";

function problemOf(text: string): VoiceProblem {
  if (/quota|credit/i.test(text)) return "voice_quota";
  if (/api.?key|authenti|unauthori|permission/i.test(text)) return "voice_key";
  if (/voice|subscription|plan|tier/i.test(text)) return "voice_plan";
  return "voice_failed";
}

type ServerMessage = { audio?: string | null; is_final?: boolean; error?: string; message?: string };

export function openVoice(voiceId: string, on: { audio: (base64: string) => void; problem: (p: VoiceProblem) => void }) {
  const url = new URL("/v1/text-to-dialogue/stream-input", HOST.replace(/^http/, "ws"));
  url.searchParams.set("model_id", MODEL);
  url.searchParams.set("output_format", `pcm_${SAMPLE_RATE}`);
  const socket = new WebSocket(url);

  let over = false, buffer = "", flushed = false;
  const waiting: string[] = [];
  let settle = () => {};
  const finished = new Promise<void>((r) => { settle = r; });

  const end = (p?: VoiceProblem, detail?: string) => {
    if (over) return;
    over = true;
    clearInterval(alive); clearTimeout(silence);
    if (p) { console.error(`[mira] ${p}:`, detail); on.problem(p); }
    try { socket.close(); } catch { /* never opened */ }
    settle();
  };
  const put = (o: object) => {
    if (over) return;
    const line = JSON.stringify(o);
    if (socket.readyState === WebSocket.OPEN) socket.send(line); else waiting.push(line);
  };

  // The service hangs up after 20 quiet seconds; Claude may think for a while first.
  const alive = setInterval(() => put({ keep_alive: true }), 10000);
  let silence: ReturnType<typeof setTimeout> | undefined;
  const expectSound = () => { clearTimeout(silence); silence = setTimeout(() => end("voice_failed", "no answer for 15 s"), 15000); };

  socket.onopen = () => {
    socket.send(JSON.stringify({ voices: [voiceId], xi_api_key: process.env.ELEVENLABS_API_KEY }));
    for (const line of waiting.splice(0)) socket.send(line);
  };
  socket.onmessage = (e) => {
    if (over) return;
    let m: ServerMessage;
    try { m = JSON.parse(String(e.data)); } catch { return; }
    if (m.error) return end(problemOf(`${m.error} ${m.message ?? ""}`), `${m.error} ${m.message ?? ""}`);
    if (m.audio) { on.audio(m.audio); if (closing) expectSound(); }
    if (m.is_final) end();
  };
  socket.onerror = () => end("voice_failed", "connection error");
  socket.onclose = (e) => end(problemOf(e.reason), `closed ${e.code} ${e.reason}`);

  let closing = false;
  const speak = (text: string) => put({ inputs: [{ text, voice_id: voiceId, new_turn: false }] });

  return {
    /** Sends whole sentences on; the first one is spoken at once instead of waiting for more. */
    add(text: string) {
      buffer += text;
      for (let m; (m = buffer.match(/^[\s\S]*?[.!?。！？…\n]+["'”’)]*\s+/)); ) {
        buffer = buffer.slice(m[0].length);
        speak(m[0]);
        if (!flushed) { flushed = true; put({ flush: true }); }
      }
    },
    /** Nothing more to say: resolves when the last sound has arrived. */
    async close() {
      if (buffer.trim()) speak(buffer);
      buffer = "";
      closing = true;
      if (!over) { put({ close_socket: true }); expectSound(); }
      await finished;
    },
    cancel() { end(); },
  };
}

export type Voice = { id: string; name: string; about: string; preview: string };

type ApiVoice = {
  voice_id: string; name: string; description?: string | null; preview_url?: string | null;
  labels?: Record<string, string> | null;
  verified_languages?: { language: string; preview_url?: string | null }[] | null;
};

/** The account's voices, the ones that suit MIRA best first: female like her figure, then Korean, then young. */
export async function listVoices(): Promise<Voice[]> {
  const r = await fetch(new URL("/v2/voices?page_size=100", HOST), {
    headers: { "xi-api-key": process.env.ELEVENLABS_API_KEY ?? "" },
    signal: AbortSignal.timeout(10000), cache: "no-store",
  });
  if (!r.ok) throw new Error(`voices ${r.status}`);
  const { voices } = (await r.json()) as { voices: ApiVoice[] };
  const korean = (v: ApiVoice) => v.verified_languages?.find((l) => /^ko/i.test(l.language));
  const score = (v: ApiVoice) => {
    const l = v.labels ?? {};
    return (korean(v) ? 4 : 0) + (l.gender === "female" ? 8 : 0) + (l.age === "young" ? 2 : 0) +
      (/conversational|social/.test(`${l.use_case} ${l.descriptive}`) ? 1 : 0) + (v.voice_id === STOCK_VOICE ? 0.5 : 0);
  };
  return [...voices].sort((a, b) => score(b) - score(a)).map((v) => ({
    id: v.voice_id,
    name: v.name,
    about: [v.labels?.gender, v.labels?.age, v.labels?.descriptive].filter(Boolean).join(", "),
    preview: korean(v)?.preview_url || v.preview_url || "",
  }));
}
