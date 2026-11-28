"use client";

import { ArrowDown } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import type { ChatErrorInfo, ChatMessage, ChatStatus } from "./types";
import { MessageBubble } from "./message-bubble";
import { ChatError } from "./chat-error";
import { isNearBottom, shouldFollowScroll } from "./chat-presentation";

interface MessageListProps {
  messages: readonly ChatMessage[];
  status: ChatStatus;
  error: ChatErrorInfo | null;
  notice?: string | undefined;
  historyLoading?: boolean;
  activity?: string | undefined;
  announcement?: string | undefined;
  onRetryHistory?: (() => void) | undefined;
  conversationId?: string | null;
}

export function MessageList({ messages, status, error, notice, historyLoading, activity, announcement, conversationId, onRetryHistory }: MessageListProps) {
  const viewport = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const previousBottom = useRef<number | null>(null);
  const [away, setAway] = useState(false);

  function syncScroll(area: HTMLDivElement) {
    const bottom = Math.max(0, area.scrollHeight - area.clientHeight);
    following.current = following.current && shouldFollowScroll(area.scrollTop, previousBottom.current, bottom);
    if (following.current) area.scrollTop = bottom;
    previousBottom.current = bottom;
  }

  useLayoutEffect(() => {
    const area = viewport.current;
    const transcript = content.current;
    if (!area || !transcript) return;
    following.current = true;
    previousBottom.current = null;
    syncScroll(area);
    const observer = new ResizeObserver(() => {
      syncScroll(area);
      setAway(!isNearBottom(area.scrollTop, area.clientHeight, area.scrollHeight));
    });
    observer.observe(area);
    observer.observe(transcript);
    return () => observer.disconnect();
  }, [conversationId, historyLoading]);

  useLayoutEffect(() => {
    const area = viewport.current;
    if (area) syncScroll(area);
  }, [messages, activity, error, notice]);

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div ref={viewport} aria-label="Conversation" role="region" tabIndex={0}
        className="billy-transcript billy-focus min-h-0 flex-1 overflow-y-auto overscroll-contain"
        onScroll={(event) => {
          const area = event.currentTarget;
          following.current = isNearBottom(area.scrollTop, area.clientHeight, area.scrollHeight);
          previousBottom.current = Math.max(0, area.scrollHeight - area.clientHeight);
          setAway(!following.current);
        }}>
        <div ref={content} className="billy-reading-width flex flex-col gap-5 px-4 pb-5 pt-6 sm:px-6">
          {notice ? <p className="text-xs text-secondary-text">{notice}</p> : null}
          {messages.map((message) => <MessageBubble key={message.id} message={message} />)}
          <div role="status" className={activity || historyLoading || status === "loading" ? "text-sm text-secondary-text" : "sr-only"}>
            {activity ?? (historyLoading ? "Loading conversation…" : status === "loading" ? "Waiting for BILLY…" : announcement ?? "")}
          </div>
          {error ? <ChatError error={error} onRetry={onRetryHistory} /> : null}
        </div>
      </div>
      {away ? (
        <button type="button" onClick={() => {
          const area = viewport.current;
          if (!area) return;
          following.current = true;
          area.scrollTop = area.scrollHeight;
          previousBottom.current = Math.max(0, area.scrollHeight - area.clientHeight);
          area.focus({ preventScroll: true });
          setAway(false);
        }} className="billy-control absolute bottom-2 left-1/2 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-full text-xs shadow-sm">
          <ArrowDown size={15} aria-hidden="true" /> Latest messages
        </button>
      ) : null}
    </div>
  );
}
