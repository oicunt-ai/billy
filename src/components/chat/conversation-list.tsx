import { Pin, PinOff } from "lucide-react";
import { useSyncExternalStore } from "react";
import type { PublicConversation } from "@/lib/gateway-chat";
import { ConversationMenu } from "./conversation-menu";
import { conversationTitle, groupConversationHistory, groupConversations } from "./conversation-utils";

export type ConversationListStatus = "loading" | "ready" | "error" | "login-required" | "disabled";

interface ConversationListProps {
  readonly status: ConversationListStatus;
  readonly conversations: readonly PublicConversation[];
  readonly activeId: string | null;
  readonly hasMore: boolean;
  readonly searching?: boolean;
  readonly errorMessage?: string | undefined;
  readonly onSelect: (id: string) => void;
  readonly onRename: (conversation: PublicConversation) => void;
  readonly onDelete: (conversation: PublicConversation) => void;
  readonly onTogglePin: (conversation: PublicConversation) => void | Promise<void>;
  readonly pendingId?: string | null | undefined;
}

const actionClass = "billy-nav-button inline-flex items-center size-9 shrink-0 justify-center text-secondary-text";

function getLocalDay() {
  const today = new Date();
  return today.setHours(0, 0, 0, 0);
}

function subscribeToLocalDay(notify: () => void) {
  const timer = window.setInterval(notify, 60_000);
  return () => window.clearInterval(timer);
}

export function ConversationList({
  status, conversations, activeId, hasMore, searching, errorMessage,
  onSelect, onRename, onDelete, onTogglePin, pendingId,
}: ConversationListProps) {
  const localDay = useSyncExternalStore(subscribeToLocalDay, getLocalDay, () => null);
  if (status !== "ready") {
    const notes = {
      loading: "Loading conversations…",
      "login-required": "Sign in to load conversations.",
      disabled: "Conversation history is unavailable in this environment.",
      error: errorMessage ?? "Could not load conversations.",
    };
    return (
      <p role={status === "error" ? "alert" : "status"}
        className={status === "error" ? "px-2 py-4 text-sm text-danger" : "px-2 py-4 text-sm text-secondary-text"}>
        {notes[status]}
      </p>
    );
  }

  const { pinned, others } = groupConversations(conversations);
  const groups = localDay === null
    ? [{ label: "Pinned", conversations: pinned }, { label: "Conversations", conversations: others }]
        .filter((group) => group.conversations.length > 0)
    : groupConversationHistory(conversations, new Date(localDay));
  return (
    <div className="flex flex-col gap-4">
      {groups.map(({ label, conversations }) => (
        <section key={label} aria-label={label}>
          <h3 className="px-2 pb-1 text-xs font-medium text-secondary-text">{label}</h3>
          <ul className="flex flex-col gap-0.5">
            {conversations.map((conversation) => {
              const title = conversationTitle(conversation);
              const active = conversation.id === activeId;
              const busy = conversation.id === pendingId;
              const PinAction = conversation.pinned ? PinOff : Pin;
              const pinLabel = (conversation.pinned ? "Unpin " : "Pin ") + title;
              return (
                <li key={conversation.id} data-conversation-row={conversation.id}
                  className={active ? "flex min-w-0 items-center rounded-lg bg-selected" : "flex min-w-0 items-center rounded-lg hover:bg-[var(--billy-hover)]"}>
                  <button type="button" onClick={() => onSelect(conversation.id)} aria-current={active ? "true" : undefined}
                    title={title} className="billy-focus min-w-0 flex-1 truncate rounded-lg px-2 py-2 text-left text-sm aria-current:font-semibold">
                    {title}
                  </button>
                  <ConversationMenu label={"Actions for " + title} disabled={busy} triggerClassName={actionClass}
                    items={[
                      { key: "rename", label: "Rename", onSelect: () => onRename(conversation) },
                      { key: "delete", label: "Delete", destructive: true, onSelect: () => onDelete(conversation) },
                    ]} />
                  <button type="button" onClick={async (event) => {
                    const history = event.currentTarget.closest("nav");
                    await onTogglePin(conversation);
                    requestAnimationFrame(() => {
                      if (document.activeElement !== document.body) return;
                      const row = history?.querySelector(`[data-conversation-row="${CSS.escape(conversation.id)}"]`);
                      row?.querySelector("button")?.focus();
                    });
                  }} disabled={busy}
                    aria-pressed={conversation.pinned} title={pinLabel} aria-label={pinLabel} className={actionClass}>
                    <PinAction size={16} strokeWidth={1.75} aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {groups.length === 0 ? (
        <p className="px-2 py-4 text-sm text-secondary-text">
          {searching ? "No loaded titles match." : "No conversations yet."}
        </p>
      ) : null}
      {hasMore ? <p className="px-2 text-xs text-secondary-text">Showing loaded conversations.</p> : null}
    </div>
  );
}
