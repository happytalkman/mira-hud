"use client";

// What was said, in words: captions for the voice conversation, and a line to type instead.

import { useEffect, useRef, useState } from "react";
import type { SpeechLang } from "../lib/speech";
import type { Turn } from "./useConversation";

type Props = {
  turns: Turn[]; hearing: string; error: string; lang: SpeechLang;
  onLang: (l: SpeechLang) => void; onSend: (text: string) => void; onClear: () => void;
};

export default function MiraChat({ turns, hearing, error, lang, onLang, onSend, onClear }: Props) {
  const [draft, setDraft] = useState("");
  const log = useRef<HTMLDivElement>(null);
  const ko = lang === "ko-KR";
  useEffect(() => { if (log.current) log.current.scrollTop = log.current.scrollHeight; }, [turns, hearing, error]);

  return (
    <section className="mira-chat" aria-label={ko ? "MIRA와의 대화" : "Conversation with MIRA"}>
      <div className="mira-chat-log" ref={log}>
        {turns.map((t, i) => (
          <p key={i} className={t.role}><b>{t.role === "user" ? (ko ? "나" : "You") : "MIRA"}</b>{t.text}</p>
        ))}
        {hearing && <p className="user hearing"><b>{ko ? "나" : "You"}</b>{hearing}</p>}
        {error && <p className="problem" role="alert">{error}</p>}
      </div>
      <form onSubmit={(e) => { e.preventDefault(); if (draft.trim()) { onSend(draft); setDraft(""); } }}>
        <input value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={4000}
          placeholder={ko ? "말 대신 입력하기" : "Type instead"} aria-label={ko ? "메시지 입력" : "Message"} />
        <button type="button" onClick={() => onLang(ko ? "en-US" : "ko-KR")}
          aria-label={ko ? "음성 인식 언어: 한국어. 영어로 바꾸기" : "Speech language: English. Switch to Korean"}>{ko ? "한국어" : "EN"}</button>
        {turns.length > 0 && <button type="button" onClick={onClear}>{ko ? "새 대화" : "Clear"}</button>}
      </form>
    </section>
  );
}
