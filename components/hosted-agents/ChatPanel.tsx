"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { CHAT_LIMITS } from "@/lib/hosted-agents/config";
import { FAILED_TEXT } from "@/lib/hosted-agents/copy";
import "./hosted-chat.css";

type Line = { role: "user" | "assistant" | "notice"; content: string };

export type ChatResponse = {
  state?: string;
  text?: string;
  messagesUsed?: number;
  messagesTotal?: number;
};

/** A random id per visit, so the owner's history can group one conversation. */
function newConversationId(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * The chat itself: header, AI disclosure, messages, input. Used by the
 * public page (/a/<slug>) and the owner's test chat. Sends only the new
 * message, the earlier user/assistant turns and a conversation id; the
 * server cleans the history again and builds the system prompt itself.
 */
export default function ChatPanel({
  endpoint,
  businessName,
  subtitle,
  greeting,
  disclosure,
  footer,
  onResponse,
  disabledReason,
}: {
  endpoint: string;
  businessName: string;
  subtitle: string;
  greeting: string;
  disclosure: string;
  footer?: React.ReactNode;
  onResponse?: (response: ChatResponse) => void;
  /** When set, the input is off and this note is shown instead. */
  disabledReason?: string | null;
}) {
  const [lines, setLines] = useState<Line[]>([]);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [closed, setClosed] = useState(false);
  const conversationId = useMemo(newConversationId, []);
  const logRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const log = logRef.current;
    if (log) log.scrollTop = log.scrollHeight;
  }, [lines, sending]);

  const blocked = closed || Boolean(disabledReason);
  const trimmed = draft.trim();
  const tooLong = trimmed.length > CHAT_LIMITS.messageChars;

  async function send() {
    if (!trimmed || tooLong || sending || blocked) return;
    const history = lines
      .filter((line): line is { role: "user" | "assistant"; content: string } => line.role !== "notice")
      .slice(-CHAT_LIMITS.historyTurns);
    setLines((prev) => [...prev, { role: "user", content: trimmed }]);
    setDraft("");
    setSending(true);
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message: trimmed, history, conversationId }),
      });
      const data = (await res.json().catch(() => ({}))) as ChatResponse;
      onResponse?.(data);
      const text = typeof data.text === "string" && data.text ? data.text : FAILED_TEXT;
      if (data.state === "reply") {
        setLines((prev) => [...prev, { role: "assistant", content: text }]);
      } else {
        setLines((prev) => [...prev, { role: "notice", content: text }]);
        if (data.state === "unavailable" || data.state === "contact_business") setClosed(true);
      }
    } catch {
      setLines((prev) => [...prev, { role: "notice", content: FAILED_TEXT }]);
    } finally {
      setSending(false);
    }
  }

  return (
    <section className="hc-panel" dir="rtl" lang="ar" aria-label={businessName}>
      <header className="hc-head">
        <span className="hc-avatar" aria-hidden="true">
          {businessName.trim().charAt(0) || "م"}
        </span>
        <div>
          <div className="hc-title" dir="auto">
            {businessName}
          </div>
          <div className="hc-sub">{subtitle}</div>
        </div>
      </header>
      <p className="hc-note">
        <Bilingual text={disclosure} />
      </p>

      <div className="hc-log" ref={logRef} role="log" aria-live="polite">
        <div className="hc-msg hc-msg-assistant" dir="auto">
          <Paragraphs text={greeting} />
        </div>
        {lines.map((line, i) => (
          <div
            key={i}
            dir="auto"
            className={
              line.role === "user" ? "hc-msg hc-msg-user" : line.role === "assistant" ? "hc-msg hc-msg-assistant" : "hc-msg hc-msg-notice"
            }
          >
            <Paragraphs text={line.content} />
          </div>
        ))}
        {sending ? (
          <div className="hc-typing" aria-live="polite">
            يكتب… · <span lang="en" dir="ltr">typing…</span>
          </div>
        ) : null}
        {disabledReason ? (
          <div className="hc-msg hc-msg-notice" dir="auto">
            <Paragraphs text={disabledReason} />
          </div>
        ) : null}
      </div>

      <form
        className="hc-form"
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        <textarea
          className="hc-input"
          rows={1}
          value={draft}
          disabled={blocked}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void send();
            }
          }}
          placeholder="اكتب رسالتك… · Type a message…"
          aria-label="رسالتك · Your message"
          dir="auto"
          enterKeyHint="send"
        />
        <button type="submit" className="hc-send" disabled={!trimmed || tooLong || sending || blocked}>
          إرسال
        </button>
      </form>
      {draft.length > CHAT_LIMITS.messageChars * 0.8 ? (
        <div className="hc-count" aria-live="polite">
          <bdi dir="ltr">
            {trimmed.length} / {CHAT_LIMITS.messageChars}
          </bdi>
        </div>
      ) : null}
      {footer ? <div className="hc-foot">{footer}</div> : null}
    </section>
  );
}

/**
 * Text that may hold an Arabic and an English paragraph (separated by a
 * blank line). Each paragraph gets its own direction, so English
 * punctuation stays at the end of its sentence inside a right-to-left page.
 */
function Paragraphs({ text }: { text: string }) {
  const parts = text.split(/\n{2,}/);
  if (parts.length === 1) return <>{text}</>;
  return (
    <>
      {parts.map((part, i) => (
        <span key={i} className="hc-para" dir="auto">
          {part}
        </span>
      ))}
    </>
  );
}

/** "Arabic · English" on one line, each half isolated in its own direction. */
function Bilingual({ text }: { text: string }) {
  const [ar, ...rest] = text.split(" · ");
  if (rest.length === 0) return <>{text}</>;
  return (
    <>
      <bdi dir="auto">{ar}</bdi> ·{" "}
      <bdi dir="auto">{rest.join(" · ")}</bdi>
    </>
  );
}
