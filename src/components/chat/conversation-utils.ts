import type { PublicConversation } from "../../lib/gateway-chat.ts";

/** Mirrors the public conversation contract's title ceiling (platform contracts/ai.ts). */
export const MAX_CONVERSATION_TITLE_LENGTH = 200;

/** Display title for a conversation row or dialog, never empty. */
export function conversationTitle(conversation: PublicConversation): string {
  return conversation.title !== null && conversation.title !== ""
    ? conversation.title
    : "Untitled conversation";
}

/** Case-insensitive title filter; untitled conversations never match a query. */
export function filterConversations(
  conversations: readonly PublicConversation[],
  query: string,
): readonly PublicConversation[] {
  const needle = query.trim().toLowerCase();
  if (needle === "") {
    return conversations;
  }
  return conversations.filter((conversation) =>
    (conversation.title ?? "").toLowerCase().includes(needle),
  );
}

/** Merge live keyset pages without duplicating IDs; incoming rows are authoritative. */
export function mergeConversationPages(
  existing: readonly PublicConversation[], incoming: readonly PublicConversation[],
): PublicConversation[] {
  const ordered = existing.map((conversation) => conversation.id);
  const byId = new Map(existing.map((conversation) => [conversation.id, conversation]));
  for (const conversation of incoming) {
    if (!byId.has(conversation.id)) ordered.push(conversation.id);
    byId.set(conversation.id, conversation);
  }
  return ordered.flatMap((id) => {
    const conversation = byId.get(id);
    return conversation ? [conversation] : [];
  });
}

/**
 * Split history into the pinned section and everything else. Server order
 * (most recently updated first) is preserved inside each group, so
 * pinning a conversation never reshuffles the rest of the list.
 */
export function groupConversations(conversations: readonly PublicConversation[]): {
  readonly pinned: readonly PublicConversation[];
  readonly others: readonly PublicConversation[];
} {
  const pinned: PublicConversation[] = [];
  const others: PublicConversation[] = [];
  for (const conversation of conversations) {
    (conversation.pinned ? pinned : others).push(conversation);
  }
  return { pinned, others };
}

/** Group by local calendar day and keep server order within each group. */
export function groupConversationHistory(conversations: readonly PublicConversation[], now: Date) {
  const { pinned, others } = groupConversations(conversations);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).getTime();
  const lastWeek = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 7).getTime();
  const groups = [
    { label: "Pinned", conversations: [...pinned] },
    { label: "Today", conversations: [] as PublicConversation[] },
    { label: "Yesterday", conversations: [] as PublicConversation[] },
    { label: "Previous 7 days", conversations: [] as PublicConversation[] },
    { label: "Older", conversations: [] as PublicConversation[] },
  ];
  for (const conversation of others) {
    const updated = Date.parse(conversation.updatedAt);
    const index = updated >= today ? 1 : updated >= yesterday ? 2 : updated >= lastWeek ? 3 : 4;
    groups[index]?.conversations.push(conversation);
  }
  return groups.filter((group) => group.conversations.length !== 0);
}
