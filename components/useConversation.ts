"use client";

/**
 * The conversation: listen -> think -> speak -> listen again, until there is silence or a tap ends it.
 * Everything that waits belongs to a numbered turn; starting or stopping raises the number,
 * so a late answer from an earlier turn can never act.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { createSpeaker, listen, warmUpVoices, type SpeechLang } from "../lib/speech";

export type MiraState = "idle" | "listening" | "thinking" | "speaking";
export type Turn = { role: "user" | "assistant"; text: string };

const KEEP = 40; // how much of the conversation MIRA remembers
const LANG_KEY = "mira_hud_lang";

const TEXT = {
  "ko-KR": {
    no_key: "Claude API 키가 없습니다. MIRA-HUD/.env.local에 ANTHROPIC_API_KEY를 넣고 서버를 다시 켜 주세요.",
    bad_key: "Claude API 인증에 실패했습니다. 키를 확인해 주세요.",
    busy: "요청이 많습니다. 잠시 후 다시 말씀해 주세요.",
    offline: "Claude에 연결하지 못했습니다. 인터넷 연결을 확인해 주세요.",
    refused: "그 요청에는 답할 수 없습니다.",
    failed: "답변을 받지 못했습니다. 다시 시도해 주세요.",
    unsupported: "이 브라우저는 음성 인식을 지원하지 않습니다. Chrome을 쓰거나 아래에 입력해 주세요.",
    "not-allowed": "마이크가 차단되어 있습니다. 주소창에서 허용하거나 아래에 입력해 주세요.",
    "audio-capture": "마이크를 찾지 못했습니다.",
    network: "음성 인식 서비스에 연결하지 못했습니다.",
  },
  "en-US": {
    no_key: "No Claude API key. Put ANTHROPIC_API_KEY in MIRA-HUD/.env.local and restart the server.",
    bad_key: "Claude did not accept the API key. Please check it.",
    busy: "Too many requests. Please try again in a moment.",
    offline: "Could not reach Claude. Check the internet connection.",
    refused: "I can't answer that one.",
    failed: "No answer came back. Please try again.",
    unsupported: "This browser has no speech recognition. Use Chrome, or type below.",
    "not-allowed": "The microphone is blocked. Allow it in the address bar, or type below.",
    "audio-capture": "No microphone was found.",
    network: "Could not reach the speech recognition service.",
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
    const mine = turnNo.current;
    const current = () => mine === turnNo.current;
    setState("thinking");

    const asked: Turn[] = [...history.current, { role: "user", text }];
    commit(asked);

    const abort = new AbortController();
    const speaker = createSpeaker(langRef.current, {
      start: () => { if (current()) setState("speaking"); },
      end: () => { if (!current()) return; if (byVoice) loop.current.hear(); else stop(); },
    });
    halt.current = () => { abort.abort(); speaker.cancel(); };

    let reply = "", problem = "", done = false;
    try {
      let recent = asked.slice(-KEEP);
      while (recent[0].role !== "user") recent = recent.slice(1);
      const r = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: recent, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
        signal: abort.signal,
      });
      if (!r.ok || !r.body) throw new Error(String(r.status));
      const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
      let rest = "";
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        const lines = (rest + chunk.value).split("\n");
        rest = lines.pop() ?? "";
        for (const line of lines) {
          const o = JSON.parse(line) as { text?: string; error?: string; done?: boolean };
          if (!current()) return;
          if (o.text) { reply += o.text; commit([...asked, { role: "assistant", text: reply }]); speaker.add(o.text); }
          if (o.error) problem = o.error;
          if (o.done) done = true;
        }
      }
      if (!done && !problem) problem = "failed";
    } catch {
      problem = "failed";
    }
    if (!current()) return;
    if (problem) {
      stop();
      // An unanswered question is taken back, so the next one does not carry it along.
      if (!reply) commit(asked.slice(0, -1));
      return setError(message(langRef.current, problem));
    }
    speaker.close();
  }, [stop]);

  useEffect(() => { loop.current = { hear, send }; }, [hear, send]);

  /** The orb: start talking, send early, cancel the wait, or interrupt her. */
  const tap = useCallback(() => {
    warmUpVoices();
    if (state === "listening") { if (hearing) ear.current?.finish(); else stop(); }
    else if (state === "thinking") stop();
    else hear();
  }, [state, hearing, hear, stop]);

  const setLang = useCallback((l: SpeechLang) => {
    langRef.current = l;
    setLangState(l);
    try { localStorage.setItem(LANG_KEY, l); } catch { /* storage blocked */ }
  }, []);

  const clear = useCallback(() => { stop(); setError(""); commit([]); }, [stop]);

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

  return { state, turns, hearing, error, lang, setLang, tap, send, stop, clear };
}
