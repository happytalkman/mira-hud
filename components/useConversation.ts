"use client";

/**
 * The conversation: listen -> think -> speak -> listen again, until there is silence or a tap ends it.
 * Everything that waits belongs to a numbered turn; starting or stopping raises the number,
 * so a late answer from an earlier turn can never act.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { createSpeaker, listen, warmUpVoices, type SpeechLang } from "../lib/speech";
import { clearMoods, planMoods, startMoods } from "../lib/expression";
import { createPlayer, unlockAudio } from "../lib/voicePlayer";

export type MiraState = "idle" | "listening" | "thinking" | "speaking";
export type Turn = { role: "user" | "assistant"; text: string };

const KEEP = 40; // how much of the conversation MIRA remembers
const LANG_KEY = "mira_hud_lang";
const VOICE_KEY = "mira_hud_voice";

export type Voice = { id: string; name: string; about: string; preview: string };

const TEXT = {
  "ko-KR": {
    no_key: "Claude API 키가 없습니다. MIRA-HUD/.env.local에 ANTHROPIC_API_KEY를 넣고 서버를 다시 켜 주세요.",
    bad_key: "Claude API 인증에 실패했습니다. 키를 확인해 주세요.",
    busy: "요청이 많습니다. 잠시 후 다시 말씀해 주세요.",
    locked: "비밀번호를 입력하면 대화할 수 있습니다.",
    wrong_password: "비밀번호가 맞지 않습니다.",
    too_many_tries: "비밀번호를 여러 번 틀렸습니다. 10분 뒤에 다시 시도해 주세요.",
    locked_setup: "아직 대화를 열지 않은 서버입니다. 운영자가 MIRA_PASSWORD를 설정해야 합니다.",
    slow_down: "조금 빨라요. 잠시 후 다시 말씀해 주세요.",
    daily_limit: "오늘 나눌 수 있는 대화를 다 썼습니다. 내일 다시 만나요.",
    offline: "Claude에 연결하지 못했습니다. 인터넷 연결을 확인해 주세요.",
    refused: "그 요청에는 답할 수 없습니다.",
    failed: "답변을 받지 못했습니다. 다시 시도해 주세요.",
    unsupported: "이 브라우저는 음성 인식을 지원하지 않습니다. Chrome을 쓰거나 아래에 입력해 주세요.",
    "not-allowed": "마이크가 차단되어 있습니다. 주소창에서 허용하거나 아래에 입력해 주세요.",
    "audio-capture": "마이크를 찾지 못했습니다.",
    network: "음성 인식 서비스에 연결하지 못했습니다.",
    voice_key: "ElevenLabs 키가 맞지 않아 기본 음성으로 말합니다. 키와 Text to Speech 권한을 확인해 주세요.",
    voice_quota: "ElevenLabs 사용량을 다 써서 기본 음성으로 말합니다.",
    voice_plan: "지금 요금제로는 이 목소리를 쓸 수 없습니다. 다른 목소리를 골라 주세요.",
    voice_failed: "ElevenLabs 음성에 문제가 생겨 기본 음성으로 말합니다.",
  },
  "en-US": {
    no_key: "No Claude API key. Put ANTHROPIC_API_KEY in MIRA-HUD/.env.local and restart the server.",
    bad_key: "Claude did not accept the API key. Please check it.",
    busy: "Too many requests. Please try again in a moment.",
    locked: "Enter the password to talk.",
    wrong_password: "That password is not right.",
    too_many_tries: "Too many wrong passwords. Please try again in 10 minutes.",
    locked_setup: "This server is not open for talking yet. Its owner needs to set MIRA_PASSWORD.",
    slow_down: "That was quick. Please try again in a moment.",
    daily_limit: "Today's conversations are used up. See you tomorrow.",
    offline: "Could not reach Claude. Check the internet connection.",
    refused: "I can't answer that one.",
    failed: "No answer came back. Please try again.",
    unsupported: "This browser has no speech recognition. Use Chrome, or type below.",
    "not-allowed": "The microphone is blocked. Allow it in the address bar, or type below.",
    "audio-capture": "No microphone was found.",
    network: "Could not reach the speech recognition service.",
    voice_key: "ElevenLabs did not accept the key, so the browser voice is used. Check the key and its Text to Speech permission.",
    voice_quota: "The ElevenLabs quota is used up, so the browser voice is used.",
    voice_plan: "Your ElevenLabs plan cannot use this voice. Please pick another.",
    voice_failed: "The ElevenLabs voice failed, so the browser voice is used.",
  },
} as const;

const message = (lang: SpeechLang, code: string) => {
  const t: Record<string, string> = TEXT[lang];
  return t[code === "service-not-allowed" ? "not-allowed" : code] ?? t.failed;
};

export function useConversation() {
  const [state, setState] = useState<MiraState>("idle");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [hearing, setHearing] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState(""); // about the voice; stays while the talk goes on
  const [voices, setVoices] = useState<Voice[]>([]);
  const [voice, setVoiceState] = useState("");
  const voiceRef = useRef("");
  const [locked, setLocked] = useState(false); // the server wants a password first
  const [lang, setLangState] = useState<SpeechLang>("ko-KR");

  const history = useRef<Turn[]>([]);
  const langRef = useRef<SpeechLang>("ko-KR");
  const turnNo = useRef(0);
  const halt = useRef<() => void>(() => {});
  const ear = useRef<{ finish: () => void; cancel: () => void } | null>(null);

  const commit = (list: Turn[]) => { history.current = list; setTurns(list); };

  const stop = useCallback(() => {
    turnNo.current++;
    halt.current();
    halt.current = () => {};
    clearMoods();
    ear.current = null;
    setHearing("");
    setState("idle");
  }, []);

  // hear and send call each other in turn, so they are reached through a ref.
  const loop = useRef<{ hear: () => void; send: (text: string, byVoice: boolean) => void }>({ hear() {}, send() {} });

  const hear = useCallback(() => {
    stop();
    setError("");
    const mine = turnNo.current;
    setState("listening");
    ear.current = listen(langRef.current, {
      words: setHearing,
      done: (text, problem) => {
        if (mine !== turnNo.current) return;
        if (text) return loop.current.send(text, true);
        stop();
        if (problem) setError(message(langRef.current, problem));
      },
    });
    if (mine === turnNo.current) halt.current = ear.current.cancel;
  }, [stop]);

  const send = useCallback(async (raw: string, byVoice: boolean) => {
    const text = raw.trim().slice(0, 4000);
    if (!text) return;
    stop();
    setError("");
    setNotice("");
    unlockAudio();
    const mine = turnNo.current;
    const current = () => mine === turnNo.current;
    setState("thinking");

    const asked: Turn[] = [...history.current, { role: "user", text }];
    commit(asked);

    const abort = new AbortController();
    const cues = {
      start: () => { if (current()) { startMoods(); setState("speaking"); } },
      end: () => { if (!current()) return; if (byVoice) loop.current.hear(); else stop(); },
    };
    let player: ReturnType<typeof createPlayer> | null = null; // the voice service
    let speaker: ReturnType<typeof createSpeaker> | null = null; // the browser's own voice
    halt.current = () => { abort.abort(); player?.cancel(); speaker?.cancel(); };

    let reply = "", problem = "", done = false;
    try {
      let recent = asked.slice(-KEEP);
      while (recent[0].role !== "user") recent = recent.slice(1);
      const r = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: recent, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, voice: voiceRef.current }),
        signal: abort.signal,
      });
      if (!r.ok || !r.body) {
        problem = (await r.json().catch(() => null))?.error ?? "failed";
        if (problem === "locked") setLocked(true);
        throw new Error(problem);
      }
      const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
      let rest = "";
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        const lines = (rest + chunk.value).split("\n");
        rest = lines.pop() ?? "";
        for (const line of lines) {
          const o = JSON.parse(line) as { voice?: number; text?: string; audio?: string; voiceProblem?: string; error?: string; done?: boolean };
          if (!current()) return;
          if (o.text) { reply += o.text; planMoods(reply); commit([...asked, { role: "assistant", text: reply }]); speaker?.add(o.text); }
          if (o.voice) player = createPlayer(o.voice, cues);
          if (o.voice === 0) speaker = createSpeaker(langRef.current, cues);
          if (o.audio) player?.add(o.audio);
          if (o.voiceProblem) {
            setNotice(message(langRef.current, o.voiceProblem));
            // Not a sound yet: the browser says it all. Otherwise a second voice would be stranger than the gap.
            if (!player?.heard) { player?.cancel(); player = null; speaker = createSpeaker(langRef.current, cues); speaker.add(reply); }
          }
          if (o.error) problem = o.error;
          if (o.done) done = true;
        }
      }
      if (!done && !problem) problem = "failed";
    } catch {
      problem ||= "failed";
    }
    if (!current()) return;
    if (problem) {
      stop();
      // An unanswered question is taken back, so the next one does not carry it along.
      if (!reply) commit(asked.slice(0, -1));
      return setError(message(langRef.current, problem));
    }
    (player ?? speaker)?.close();
  }, [stop]);

  useEffect(() => { loop.current = { hear, send }; }, [hear, send]);

  /** The orb: start talking, send early, cancel the wait, or interrupt her. */
  const tap = useCallback(() => {
    warmUpVoices();
    unlockAudio();
    if (locked) return setError(message(langRef.current, "locked"));
    if (state === "listening") { if (hearing) ear.current?.finish(); else stop(); }
    else if (state === "thinking") stop();
    else hear();
  }, [locked, state, hearing, hear, stop]);

  const setLang = useCallback((l: SpeechLang) => {
    langRef.current = l;
    setLangState(l);
    try { localStorage.setItem(LANG_KEY, l); } catch { /* storage blocked */ }
  }, []);

  const setVoice = useCallback((id: string) => {
    voiceRef.current = id;
    setVoiceState(id);
    setNotice("");
    try { localStorage.setItem(VOICE_KEY, id); } catch { /* storage blocked */ }
  }, []);

  const loadVoices = useCallback(() => {
    fetch("/api/voices").then(async (r) => {
      const d = await r.json() as { voices: Voice[]; selected: string; error?: string };
      setLocked(d.error === "locked");
      if (!r.ok) return;
      let kept: string | null = null;
      try { kept = localStorage.getItem(VOICE_KEY); } catch { /* storage blocked */ }
      const pick = d.voices.some((v) => v.id === kept) ? kept! : d.selected;
      voiceRef.current = pick;
      setVoices(d.voices);
      setVoiceState(pick);
    }).catch(() => {});
  }, []);
  useEffect(loadVoices, [loadVoices]);

  /** Sends the password; the server answers with a cookie. */
  const unlock = useCallback(async (password: string) => {
    setError("");
    try {
      const r = await fetch("/api/enter", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password }) });
      if (r.ok) return loadVoices();
      setError(message(langRef.current, (await r.json()).error));
    } catch { setError(message(langRef.current, "failed")); }
  }, [loadVoices]);

  const clear = useCallback(() => { stop(); setError(""); setNotice(""); commit([]); }, [stop]);

  useEffect(() => {
    let l: string | null = null;
    try { l = localStorage.getItem(LANG_KEY); } catch { /* storage blocked */ }
    const pick: SpeechLang = l === "ko-KR" || l === "en-US" ? l : navigator.language.startsWith("ko") ? "ko-KR" : "en-US";
    langRef.current = pick;
    setLangState(pick);
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") stop(); };
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("keydown", onKey); turnNo.current++; halt.current(); };
  }, [stop]);

  return { state, turns, hearing, error, notice, voices, voice, locked, unlock, setVoice, lang, setLang, tap, send, stop, clear };
}
