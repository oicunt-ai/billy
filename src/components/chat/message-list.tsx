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
  earlierAvailable?: boolean;
  earlierLoading?: boolean;
  earlierDisabled?: boolean;
  earlierError?: string | null;
  onLoadEarlier?: (() => void) | undefined;
}

export function MessageList({ messages, status, error, notice, historyLoading, activity, announcement, conversationId, onRetryHistory,
  earlierAvailable, earlierLoading, earlierDisabled, earlierError, onLoadEarlier }: MessageListProps) {
  const viewport = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const previousBottom = useRef<number | null>(null);
  const [away, setAway] = useState(false);
  const prependAnchor = useRef<{ node: HTMLElement; offset: number } | null>(null);
  const earlierButton = useRef<HTMLButtonElement>(null);
  const restoreEarlierFocus = useRef(false);

  function captureAnchor(area: HTMLElement) {
    const top = area.getBoundingClientRect().top;
    const node = Array.from(area.querySelectorAll<HTMLElement>("[data-history-message]"))
      .find((item) => item.getBoundingClientRect().bottom > top);
    prependAnchor.current = node ? { node, offset: node.getBoundingClientRect().top - top } : null;
  }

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
    prependAnchor.current = null;
    restoreEarlierFocus.current = false;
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
    if (!area) return;
    const anchor = prependAnchor.current;
    if (anchor?.node.isConnected) {
      area.scrollTop += anchor.node.getBoundingClientRect().top - area.getBoundingClientRect().top - anchor.offset;
      following.current = false;
      previousBottom.current = Math.max(0, area.scrollHeight - area.clientHeight);
      setAway(!isNearBottom(area.scrollTop, area.clientHeight, area.scrollHeight));
    } else syncScroll(area);
    prependAnchor.current = null;
  }, [messages, activity, error, notice]);

  useLayoutEffect(() => {
    if (!earlierLoading && earlierError) prependAnchor.current = null;
    if (!earlierLoading && restoreEarlierFocus.current) {
      if (!earlierAvailable && document.activeElement === document.body) viewport.current?.focus({ preventScroll: true });
      restoreEarlierFocus.current = false;
    }
  }, [earlierLoading, earlierError, earlierAvailable]);

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div ref={viewport} aria-label="Conversation" role="region" tabIndex={0}
        className="billy-transcript billy-focus min-h-0 flex-1 overflow-y-auto overscroll-contain"
        onScroll={(event) => {
          const area = event.currentTarget;
          if (earlierLoading) captureAnchor(area);
          following.current = isNearBottom(area.scrollTop, area.clientHeight, area.scrollHeight);
          previousBottom.current = Math.max(0, area.scrollHeight - area.clientHeight);
          setAway(!following.current);
        }}>
        <div ref={content} className="billy-reading-width flex flex-col gap-5 px-4 pb-5 pt-6 sm:px-6">
          {earlierAvailable ? <div className="flex flex-col items-center gap-1 pb-1">
            <button ref={earlierButton} type="button" className="billy-control text-xs" aria-disabled={earlierLoading || earlierDisabled} onClick={() => {
              if (earlierLoading || earlierDisabled) return;
              const area = viewport.current;
              if (area) captureAnchor(area);
              restoreEarlierFocus.current = document.activeElement === earlierButton.current;
              onLoadEarlier?.();
            }}>
              {earlierLoading ? "Loading earlier messages…" : earlierError ? "Retry loading earlier messages" : "Load earlier messages"}
            </button>
            {earlierError ? <p role="alert" className="text-xs text-danger">{earlierError}</p> : null}
          </div> : null}
          {notice ? <p className="text-xs text-secondary-text">{notice}</p> : null}
          {messages.map((message) => <div key={message.id} data-history-message><MessageBubble message={message} /></div>)}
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
