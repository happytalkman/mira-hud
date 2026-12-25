// What MIRA's face should show while she speaks, taken from her own acting cues ([laughs], [sighs]...).

export type Mood = "warm" | "joy" | "soft" | "sad" | "surprise" | "think" | "sly";

const MOODS: [RegExp, Mood][] = [
  [/laugh|chuckl|giggl|excit|happy|joy|cheer/i, "joy"],
  [/surpris|gasp|shock|wow/i, "surprise"],
  [/sigh|sad|cry|disappoint|tired/i, "sad"],
  [/think|thought|curious|hmm|wonder/i, "think"],
  [/play|mischiev|teas|sarcas|smirk|sly/i, "sly"],
  [/gentl|soft|whisper|warm|calm|tender/i, "soft"],
];

const CHARS_PER_SECOND = 7; // roughly how fast she talks; places a later cue in time
let plan: { at: number; mood: Mood }[] = [];
let startedAt = 0;

export function planMoods(reply: string) {
  const next: typeof plan = [];
  let spoken = 0, from = 0;
  for (const m of reply.matchAll(/\[([^\]\n]{1,60})\]/g)) {
    spoken += m.index - from;
    from = m.index + m[0].length;
    const mood = MOODS.find(([r]) => r.test(m[1]))?.[1];
    if (mood) next.push({ at: spoken / CHARS_PER_SECOND, mood });
  }
  plan = next;
}
export function startMoods() { startedAt = performance.now(); }
export function clearMoods() { plan = []; startedAt = 0; }

export function currentMood(): Mood {
  if (!startedAt) return "warm";
  const t = (performance.now() - startedAt) / 1000;
  let mood: Mood = "warm";
  for (const p of plan) if (p.at <= t) mood = p.mood;
  return mood;
}
