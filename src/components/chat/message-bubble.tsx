import Image from "next/image";
import { memo } from "react";
import type { ChatMessage } from "./types";
import { MessageCopyButton, MessageMarkdown } from "./message-markdown";
import { TokenUsagePopover } from "./token-usage-popover";

const persistenceLabels = {
  pending: "Pending",
  "not-sent": "Not sent",
  unconfirmed: "Save status unknown",
  interrupted: "Interrupted · save status unknown",
};

export const MessageBubble = memo(function MessageBubble({ message }: { message: ChatMessage }) {
  const label = message.persistence && persistenceLabels[message.persistence];
  if (message.role === "user") {
    return (
      <div className="flex min-w-0 flex-col items-end gap-1">
        <div data-testid={"message-" + message.id} className="billy-user-message max-w-[90%] whitespace-pre-wrap wrap-anywhere px-4 py-2.5 sm:max-w-[75%]">
          <span className="sr-only">You said: </span>{message.content}
        </div>
        <MessageCopyButton text={message.content} label="user message" />
        {label || message.timestamp ? <p className="text-xs text-secondary-text">{[label, message.timestamp].filter(Boolean).join(" · ")}</p> : null}
      </div>
    );
  }
  const completed = !message.isStreaming && !message.persistence &&
    message.finishReason !== "cancelled" && message.finishReason !== "error";
  return (
    <article aria-label="BILLY response" className="min-w-0">
      <div className="mb-2 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <Image src="/oi-logo.png" alt="" width={24} height={24} className="rounded-full" />
        <span className="text-sm font-semibold">BILLY</span>
        {message.model ? <span className="wrap-anywhere text-xs text-secondary-text">{message.model}</span> : null}
        {message.timestamp ? <span className="text-xs text-secondary-text">{message.timestamp}</span> : null}
        {completed && message.usage ? <TokenUsagePopover usage={message.usage} /> : null}
      </div>
      {completed && message.finishReason === "length" ? <p className="mb-2 text-xs text-secondary-text">Output limit reached.</p> : null}
      {label && label !== "Pending" ? <p className="mb-2 text-xs text-secondary-text">{label}</p> : null}
      <div data-testid={"message-" + message.id} className="min-w-0">
        {message.isStreaming
          ? <div className="whitespace-pre-wrap wrap-anywhere text-[0.9375rem] leading-7">{message.content}</div>
          : <MessageMarkdown text={message.content} />}
      </div>
      {!message.isStreaming && message.content ? <div className="mt-1.5"><MessageCopyButton text={message.content} /></div> : null}
    </article>
  );
});
