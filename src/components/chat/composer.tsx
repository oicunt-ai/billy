"use client";

import Image from "next/image";
import { ArrowUp, Code2, Lightbulb, BookOpen, Square } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { isComposerSendKey } from "./chat-client";
import { MAX_MESSAGE_LENGTH, promptSuggestions, suggestedDraft, validDraft } from "./chat-presentation";

interface ComposerProps {
  disabled: boolean;
  disabledReason: string;
  onSend?: (text: string) => boolean | void;
  onStop?: (() => void) | undefined;
  clearSignal?: number;
  draft?: string;
  onDraftChange?: (draft: string) => void;
  welcome?: boolean;
  modelControl?: ReactNode;
}

const suggestionIcons = [Code2, Lightbulb, BookOpen] as const;

export function Composer({ disabled, disabledReason, onSend, onStop, clearSignal = 0, draft: controlledDraft, onDraftChange, welcome = false, modelControl }: ComposerProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [entry, setEntry] = useState({ draft: "", generation: clearSignal });
  const draft = controlledDraft ?? (entry.generation === clearSignal ? entry.draft : "");
  const helpId = useId();
  const atLimit = draft.length >= MAX_MESSAGE_LENGTH;
  const canSend = !disabled && onSend !== undefined && validDraft(draft);
  const help = draft.length > MAX_MESSAGE_LENGTH ? "Shorten this message to 8,000 characters."
    : atLimit ? "8,000-character limit reached."
    : disabled ? disabledReason : "Enter to send, Shift+Enter for a new line.";

  useLayoutEffect(() => {
    const area = textareaRef.current;
    if (!area) return;
    function resize() {
      if (!area) return;
      area.style.height = "auto";
      area.style.height = Math.min(area.scrollHeight, 160) + "px";
    }
    resize();
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, [draft]);

  function submit() {
    if (!canSend || onSend?.(draft) === false) return;
    setEntry({ draft: "", generation: clearSignal });
    onDraftChange?.("");
  }

  return (
    <div className={welcome ? "billy-welcome min-h-0 flex-1 overflow-y-auto" : "billy-composer-dock shrink-0"}>
      <div className="billy-composer-inner">
        {welcome ? (
          <div className="billy-welcome-heading">
            <Image src="/oi-logo.png" alt="BILLY" width={44} height={44} className="mx-auto rounded-full" />
            <h1 className="mt-4 text-[clamp(1.75rem,4vw,2.5rem)] font-semibold tracking-tight">How can I help?</h1>
          </div>
        ) : null}
        <form aria-label="Message composer" className="billy-composer"
          onSubmit={(event) => { event.preventDefault(); submit(); }}>
          <label htmlFor={helpId + "-input"} className="sr-only">Message BILLY</label>
          <textarea id={helpId + "-input"} ref={textareaRef} rows={1} maxLength={MAX_MESSAGE_LENGTH}
            value={draft} onChange={(event) => { setEntry({ draft: event.target.value, generation: clearSignal }); onDraftChange?.(event.target.value); }}
            aria-describedby={helpId} placeholder="Ask BILLY anything"
            className="min-h-8 w-full resize-none overflow-y-auto bg-transparent px-2 py-1 text-base leading-6 outline-none placeholder:text-secondary-text"
            onKeyDown={(event) => {
              if (isComposerSendKey({ key: event.key, shiftKey: event.shiftKey, isComposing: event.nativeEvent.isComposing })) {
                event.preventDefault();
                submit();
              }
            }}
          />
          <div className="flex min-h-9 items-center justify-end gap-2">
            {modelControl ? <div className="mr-auto hidden min-w-0 md:block">{modelControl}</div> : null}
            <span id={helpId} className={atLimit || (disabled && draft.length > 0) ? "text-xs text-secondary-text" : "sr-only"}>{help}</span>
            <button type={onStop ? "button" : "submit"} aria-label={onStop ? "Stop generation" : "Send message"}
              title={onStop ? "Stop generation" : canSend ? "Send message" : help}
              aria-describedby={onStop ? undefined : helpId} disabled={!onStop && !canSend}
              onClick={onStop ? () => { onStop(); textareaRef.current?.focus({ preventScroll: true }); } : undefined}
              className="billy-control billy-primary billy-icon shrink-0 rounded-xl">
              {onStop ? <Square size={15} strokeWidth={2} fill="currentColor" aria-hidden="true" />
                : <ArrowUp size={18} strokeWidth={2} aria-hidden="true" />}
            </button>
          </div>
        </form>
        {welcome ? (
          <div className="mt-4 flex flex-wrap justify-center gap-2" aria-label="Prompt suggestions">
            {promptSuggestions.map(({ label, prompt }, index) => {
              const Icon = suggestionIcons[index];
              return (
                <button key={label} type="button" className="billy-nav-button inline-flex items-center gap-2 border border-divider px-3 py-2 text-sm text-secondary-text"
                  onClick={() => {
                    const next = suggestedDraft(draft, prompt);
                    setEntry({ draft: next, generation: clearSignal });
                    onDraftChange?.(next);
                    textareaRef.current?.focus();
                  }}>
                  <Icon size={15} strokeWidth={1.75} aria-hidden="true" />{label}
                </button>
              );
            })}
          </div>
        ) : null}
        <p className="mt-2 text-center text-xs text-secondary-text">BILLY can make mistakes. Check important information.</p>
      </div>
    </div>
  );
}
