// Plays MIRA's streamed voice (16-bit PCM) without gaps and reports its real loudness.

let ctx: AudioContext | null = null;
let analyser: AnalyserNode | null = null;
let samples: Float32Array<ArrayBuffer> | null = null;
let playing = false;
let smooth = 0;

/** Call inside a tap or key press: browsers allow sound only after one. */
export function unlockAudio() {
  if (typeof window === "undefined") return;
  if (!ctx) {
    ctx = new AudioContext();
    analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    samples = new Float32Array(analyser.fftSize);
    analyser.connect(ctx.destination);
  }
  if (ctx.state === "suspended") ctx.resume().catch(() => {});
}

/** 0..1 while her streamed voice plays, otherwise null. */
export function speechLevel(): number | null {
  if (!playing || !analyser || !samples) return null;
  analyser.getFloatTimeDomainData(samples);
  let sum = 0;
  for (const s of samples) sum += s * s;
  const target = Math.min(1, Math.sqrt(sum / samples.length) * 5);
  smooth += (target - smooth) * (target > smooth ? 0.5 : 0.18);
  return smooth;
}

let spectrum: Uint8Array<ArrayBuffer> | null = null;

/** For the mouth: how open (0..1) and how bright the sound is (0 = "oh", 1 = "ee"); null without her streamed voice. */
export function speechShape(): { open: number; bright: number } | null {
  if (!playing || !analyser || !ctx) return null;
  spectrum ??= new Uint8Array(analyser.frequencyBinCount);
  analyser.getByteFrequencyData(spectrum);
  const hz = ctx.sampleRate / analyser.fftSize;
  let sum = 0, weighted = 0;
  for (let i = Math.floor(250 / hz); i < 3500 / hz; i++) { sum += spectrum[i]; weighted += spectrum[i] * i * hz; }
  const centre = sum ? weighted / sum : 1000;
  return { open: smooth, bright: Math.min(1, Math.max(0, (centre - 700) / 1200)) };
}

export function createPlayer(rate: number, on: { start: () => void; end: () => void }) {
  unlockAudio();
  const sources = new Set<AudioBufferSourceNode>();
  let at = 0, heard = false, closed = false, live = true;
  let odd: number | null = null; // a sample can be split across two chunks

  const check = () => {
    if (live && closed && !sources.size) { live = false; playing = false; on.end(); }
  };

  return {
    get heard() { return heard; },
    add(base64: string) {
      if (!live || !ctx || !analyser) return;
      const raw = atob(base64);
      const bytes = new Uint8Array(raw.length + (odd === null ? 0 : 1));
      let o = 0;
      if (odd !== null) { bytes[o++] = odd; odd = null; }
      for (let i = 0; i < raw.length; i++) bytes[o++] = raw.charCodeAt(i);
      if (bytes.length % 2) odd = bytes[bytes.length - 1];
      const count = bytes.length >> 1;
      if (!count) return;

      const view = new DataView(bytes.buffer);
      const buffer = ctx.createBuffer(1, count, rate);
      const channel = buffer.getChannelData(0);
      for (let i = 0; i < count; i++) channel[i] = view.getInt16(i * 2, true) / 32768;

      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(analyser);
      // A short lead absorbs uneven arrival; after a gap it starts again from now.
      if (at < ctx.currentTime + 0.02) at = ctx.currentTime + 0.12;
      source.start(at);
      at += buffer.duration;
      sources.add(source);
      source.onended = () => { sources.delete(source); check(); };
      if (!heard) { heard = true; playing = true; smooth = 0; on.start(); }
    },
    close() { closed = true; check(); },
    cancel() {
      live = false;
      if (heard) playing = false;
      for (const s of sources) { s.onended = null; try { s.stop(); } catch { /* already over */ } }
      sources.clear();
    },
  };
}
