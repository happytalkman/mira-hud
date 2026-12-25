"use client";

// What was said, in words: captions for the voice conversation, and a line to type instead.

import { useEffect, useRef, useState } from "react";
import { withoutCues, type SpeechLang } from "../lib/speech";
import type { Turn, Voice } from "./useConversation";

type Props = {
  turns: Turn[]; hearing: string; error: string; notice: string; lang: SpeechLang;
  voices: Voice[]; voice: string; active: boolean; locked: boolean; onUnlock: (password: string) => void; onVoice: (id: string) => void; onStop: () => void;
  onLang: (l: SpeechLang) => void; onSend: (text: string) => void; onClear: () => void;
};

export default function MiraChat({ turns, hearing, error, notice, lang, voices, voice, active, locked, onUnlock, onVoice, onStop, onLang, onSend, onClear }: Props) {
  const [draft, setDraft] = useState("");
  const log = useRef<HTMLDivElement>(null);
  const ko = lang === "ko-KR";
  const sample = useRef<HTMLAudioElement | null>(null);
  useEffect(() => () => sample.current?.pause(), []);
  useEffect(() => { if (active) sample.current?.pause(); }, [active]); // never talk over the conversation

  // Choosing a voice plays its sample, so the choice is made by ear.
  const choose = (id: string) => {
    onStop();
    onVoice(id);
    sample.current?.pause();
    const url = voices.find((v) => v.id === id)?.preview;
    if (url) { sample.current = new Audio(url); sample.current.play().catch(() => {}); }
  };
  useEffect(() => { if (log.current) log.current.scrollTop = log.current.scrollHeight; }, [turns, hearing, error, notice]);

  return (
    <section className="mira-chat" aria-label={ko ? "MIRA와의 대화" : "Conversation with MIRA"}>
      <div className="mira-chat-log" ref={log}>
        {turns.map((t, i) => (
          <p key={i} className={t.role}><b>{t.role === "user" ? (ko ? "나" : "You") : "MIRA"}</b>{t.role === "assistant" ? withoutCues(t.text) : t.text}</p>
        ))}
        {hearing && <p className="user hearing"><b>{ko ? "나" : "You"}</b>{hearing}</p>}
        {notice && <p className="problem" role="status">{notice}</p>}
        {error && <p className="problem" role="alert">{error}</p>}
      </div>
      {voices.length > 0 && (
        <select value={voice} onChange={(e) => choose(e.target.value)} aria-label={ko ? "MIRA의 목소리" : "MIRA's voice"}>
          {voices.map((v) => <option key={v.id} value={v.id}>{v.name}{v.about ? ` (${v.about})` : ""}</option>)}
        </select>
      )}
      {locked ? (
      <form onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); onUnlock(String(f.get("password"))); }}>
        <input name="password" type="password" required autoComplete="current-password"
          placeholder={ko ? "비밀번호" : "Password"} aria-label={ko ? "비밀번호" : "Password"} />
        <button type="submit">{ko ? "들어가기" : "Enter"}</button>
      </form>
      ) : (
      <form onSubmit={(e) => { e.preventDefault(); if (draft.trim()) { onSend(draft); setDraft(""); } }}>
        <input value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={4000}
          placeholder={ko ? "말 대신 입력하기" : "Type instead"} aria-label={ko ? "메시지 입력" : "Message"} />
        <button type="button" onClick={() => onLang(ko ? "en-US" : "ko-KR")}
          aria-label={ko ? "음성 인식 언어: 한국어. 영어로 바꾸기" : "Speech language: English. Switch to Korean"}>{ko ? "한국어" : "EN"}</button>
        {turns.length > 0 && <button type="button" onClick={onClear}>{ko ? "새 대화" : "Clear"}</button>}
      </form>
      )}
    </section>
  );
}
