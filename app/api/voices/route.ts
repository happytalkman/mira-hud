import { defaultVoice, hasVoiceKey, listVoices } from "@/lib/elevenVoice";

/** The voices MIRA can speak with. Empty without an ElevenLabs key: the browser's voice is used then. */
export const dynamic = "force-dynamic";

export async function GET() {
  if (!hasVoiceKey()) return Response.json({ voices: [], selected: "" });
  try {
    const voices = await listVoices();
    const chosen = process.env.ELEVENLABS_VOICE_ID;
    return Response.json({ voices, selected: chosen || voices[0]?.id || defaultVoice() });
  } catch (e) {
    // A key that may speak but not list voices still works with the default one.
    console.error("[mira] voices:", e instanceof Error ? e.message : e);
    return Response.json({ voices: [], selected: defaultVoice() });
  }
}
