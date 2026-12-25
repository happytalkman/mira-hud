// The browser's own ears and mouth: speech recognition in, speech synthesis out.

export type SpeechLang = "ko-KR" | "en-US";

type Recognition = {
  lang: string; interimResults: boolean; continuous: boolean;
  start(): void; stop(): void; abort(): void;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
};
type RecognitionClass = new () => Recognition;

function recognitionClass(): RecognitionClass | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionClass; webkitSpeechRecognition?: RecognitionClass };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/** Hears one utterance. onDone gets the words ("" = silence), or an error code. Nothing fires after cancel(). */
export function listen(lang: SpeechLang, on: { words: (t: string) => void; done: (t: string, error?: string) => void }) {
  const Cls = recognitionClass();
  if (!Cls) { on.done("", "unsupported"); return { finish() {}, cancel() {} }; }
  const rec = new Cls();
  let words = "", error: string | undefined, live = true;
  const end = () => { if (!live) return; live = false; on.done(words.trim(), words.trim() ? undefined : error); };
  rec.lang = lang;
  rec.interimResults = true;
  rec.continuous = false;
  rec.onresult = (e) => {
    if (!live) return;
    words = Array.from(e.results, (r) => r[0].transcript).join("");
    on.words(words.trim());
  };
  rec.onerror = (e) => { if (e.error !== "no-speech" && e.error !== "aborted") error = e.error; };
  rec.onend = end;
  try { rec.start(); } catch { error = "failed"; end(); }
  return {
    finish() { rec.stop(); },
    cancel() { live = false; rec.abort(); },
  };
}

/** Removes acting cues such as [laughs], including one that is still being written. */
export const withoutCues = (t: string) => t.replace(/\[[^\]\n]{1,60}\]\s*/g, "").replace(/\[[^\]\n]{0,60}$/, "");

const HANGUL = /[\uac00-\ud7a3]/;

function voiceFor(lang: string) {
  const base = lang.slice(0, 2);
  const fits = window.speechSynthesis.getVoices().filter((v) => v.lang.replace("_", "-").startsWith(base));
  const local = fits.filter((v) => v.localService); // on-device voices keep her words on this computer
  const pool = local.length ? local : fits;
  return pool.find((v) => v.default) ?? pool.find((v) => /yuna|samantha/i.test(v.name)) ?? pool[0] ?? null;
}

/**
 * Speaks text as it streams in, sentence by sentence.
 * onStart: her first sound. onEnd: everything has been said (or this browser cannot speak).
 */
export function createSpeaker(fallbackLang: SpeechLang, on: { start: () => void; end: () => void }) {
  const synth = typeof window !== "undefined" ? window.speechSynthesis : undefined;
  const queue: string[] = [];
  let buffer = "", closed = false, live = true, started = false, busy = false;
  let current: SpeechSynthesisUtterance | null = null; // held so the browser does not drop it mid-sentence
  let watch: ReturnType<typeof setInterval> | undefined;

  const next = () => {
    if (!live || busy) return;
    const line = queue.shift();
    if (line === undefined) {
      if (closed) { live = false; on.end(); }
      return;
    }
    if (!synth) return next();
    busy = true;
    const u = new SpeechSynthesisUtterance(line);
    current = u;
    u.lang = HANGUL.test(line) ? "ko-KR" : /[a-z]/i.test(line) ? "en-US" : fallbackLang;
    const voice = voiceFor(u.lang);
    if (voice) u.voice = voice;
    let over = false, quiet = 0;
    const finish = () => {
      if (over) return;
      over = true; clearInterval(watch);
      if (current === u) { current = null; busy = false; next(); }
    };
    u.onstart = () => { if (live && !started) { started = true; on.start(); } };
    u.onend = finish;
    u.onerror = finish;
    synth.speak(u);
    // Some browsers now and then never report the end: move on after 3 silent seconds.
    watch = setInterval(() => { quiet = synth.speaking && !synth.pending ? 0 : quiet + 1; if (quiet >= 6) { synth.cancel(); finish(); } }, 500);
  };

  const cut = (all: boolean) => {
    for (let m; (m = buffer.match(/^[\s\S]*?[.!?。！？…\n]+["'”’)]*\s+/)); ) {
      buffer = buffer.slice(m[0].length);
      const line = withoutCues(m[0]).trim();
      if (line) queue.push(line);
    }
    if (all) { const line = withoutCues(buffer).trim(); if (line) queue.push(line); buffer = ""; }
    next();
  };

  return {
    add(text: string) { if (live) { buffer += text; cut(false); } },
    close() { if (live) { closed = true; cut(true); } },
    cancel() { live = false; clearInterval(watch); current = null; synth?.cancel(); },
  };
}

/** Call inside a tap: unlocks sound on phones and loads the voice list early. */
export function warmUpVoices() {
  if (typeof window === "undefined" || !window.speechSynthesis) return;
  window.speechSynthesis.getVoices();
}
