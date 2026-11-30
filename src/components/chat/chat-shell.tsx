"use client";

import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  Sidebar,
  useSidebarCollapse,
} from "./sidebar";
import { AccountMenu } from "./account-menu";
import { SettingsDialog, type SettingsSection } from "./settings-dialog";
import { isMacPlatform, matchChatShortcut } from "./chat-shortcuts";
import { ChatHeader } from "./chat-header";
import { MessageList } from "./message-list";
import { Composer } from "./composer";
import { DevLogin } from "./dev-login";
import { ModelPicker, type ModelPickerStatus } from "./model-picker";
import { ConversationList, type ConversationListStatus } from "./conversation-list";
import { ConversationMenu } from "./conversation-menu";
import { DeleteDialog, RenameDialog } from "./conversation-dialogs";
import { conversationTitle, filterConversations, mergeConversationPages } from "./conversation-utils";
import { runCompletionStream } from "./chat-client";
import { canStopGeneration, ChatLifecycle, isSending, SessionRequired } from "./chat-lifecycle";
import { isModelSelectable, type PublicModel } from "./model-utils";
import { messageContentToText } from "./message-content";
import type { PublicConversation } from "@/lib/gateway-chat";
import type { ChatMessage, ChatStatus } from "./types";

function toModelList(body: unknown): PublicModel[] {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return [];
  }
  const models = (body as Record<string, unknown>)["models"];
  if (!Array.isArray(models)) {
    return [];
  }
  const list: PublicModel[] = [];
  for (const entry of models) {
    if (
      entry !== null &&
      typeof entry === "object" &&
      !Array.isArray(entry) &&
      typeof (entry as Record<string, unknown>)["id"] === "string" &&
      typeof (entry as Record<string, unknown>)["displayName"] === "string"
    ) {
      list.push(entry as PublicModel);
    }
  }
  return list;
}

function toConversationEntry(entry: unknown): PublicConversation | null {
  if (
    entry !== null &&
    typeof entry === "object" &&
    !Array.isArray(entry) &&
    typeof (entry as Record<string, unknown>)["id"] === "string" &&
    (entry as Record<string, unknown>)["id"] !== ""
  ) {
    return entry as PublicConversation;
  }
  return null;
}

function toConversationList(body: unknown): {
  conversations: PublicConversation[];
  hasMore: boolean;
  nextCursor: string | null;
} {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new Error("Conversation page could not be read.");
  }
  const record = body as Record<string, unknown>;
  if (!Array.isArray(record["conversations"])) {
    throw new Error("Conversation page could not be read.");
  }
  const conversations: PublicConversation[] = [];
  for (const entry of record["conversations"]) {
    const conversation = toConversationEntry(entry);
    if (conversation !== null) {
      conversations.push(conversation);
    }
  }
  const page = record["page"];
  const pageRecord = page && typeof page === "object" && !Array.isArray(page) ? page as Record<string, unknown> : null;
  if (!pageRecord || typeof pageRecord["limit"] !== "number" || typeof record["hasMore"] !== "boolean") {
    throw new Error("Conversation page metadata could not be read.");
  }
  const nextCursor = pageRecord["nextCursor"];
  if (record["hasMore"] ? typeof nextCursor !== "string" || nextCursor.length === 0 : nextCursor !== null) {
    throw new Error("Conversation continuation was invalid.");
  }
  return {
    conversations,
    hasMore: record["hasMore"],
    nextCursor: nextCursor as string | null,
  };
}

function toChatMessages(body: unknown): ChatMessage[] {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return [];
  }
  const record = body as Record<string, unknown>;
  if (!Array.isArray(record["messages"])) {
    return [];
  }
  const messages: ChatMessage[] = [];
  for (const entry of record["messages"]) {
    if (
      entry !== null &&
      typeof entry === "object" &&
      !Array.isArray(entry) &&
      typeof (entry as Record<string, unknown>)["id"] === "string"
    ) {
      const item = entry as Record<string, unknown>;
      // History content may be a string or structured parts; render text
      // only (thinking parts stay hidden) rather than dropping the message.
      const content = messageContentToText(item["content"]);
      if (content === "") {
        continue;
      }
      let timestamp: string | undefined = undefined;
      if (typeof item["createdAt"] === "string" && item["createdAt"] !== "") {
        try {
          const d = new Date(item["createdAt"] as string);
          if (!Number.isNaN(d.getTime())) {
            timestamp = d.toLocaleTimeString([], {
              hour: "numeric",
              minute: "2-digit",
            });
          }
        } catch {
          // Leave undefined
        }
      }
      messages.push({
        id: item["id"] as string,
        conversationId: typeof item["conversationId"] === "string" ? item["conversationId"] : undefined,
        turnId: typeof item["turnId"] === "string" ? item["turnId"] : undefined,
        sequenceNumber: typeof item["sequenceNumber"] === "number" ? item["sequenceNumber"] : undefined,
        completionId: typeof item["completionId"] === "string" ? item["completionId"] : undefined,
        role: item["role"] === "user" ? "user" : "assistant",
        content,
        model: typeof item["model"] === "string" ? item["model"] : undefined,
        timestamp,
      });
    }
  }
  return messages;
}

function bffErrorMessage(body: unknown, fallback: string): string {
  if (body !== null && typeof body === "object" && !Array.isArray(body)) {
    const error = (body as Record<string, unknown>)["error"];
    if (error !== null && typeof error === "object" && !Array.isArray(error)) {
      const message = (error as Record<string, unknown>)["message"];
      if (typeof message === "string" && message !== "") {
        return message;
      }
    }
  }
  return fallback;
}

/** Raise and delete go through the BFF only; failures surface as messages. */
async function requestConversationMutation(
  method: "PATCH" | "DELETE",
  id: string,
  signal: AbortSignal,
  body?: Record<string, unknown>,
): Promise<unknown> {
  const fallback =
    method === "DELETE"
      ? "Could not delete the conversation."
      : "Could not update the conversation.";
  let response: Response;
  try {
    response = await fetch(`/api/conversations/${encodeURIComponent(id)}`, {
      method,
      signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
      headers:
        body === undefined
          ? { Accept: "application/json" }
          : { "Content-Type": "application/json", Accept: "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch {
    throw new Error("Could not reach BILLY.");
  }
  if (response.status === 401) throw new SessionRequired();
  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok) {
    throw new Error(bffErrorMessage(payload, fallback));
  }
  return payload;
}

/** The server's copy of a conversation is authoritative for the list. */
function replaceConversation(
  conversations: readonly PublicConversation[],
  updated: PublicConversation,
): PublicConversation[] {
  return conversations.map((conversation) =>
    conversation.id === updated.id ? { ...conversation, ...updated } : conversation,
  );
}

async function createConversation(signal: AbortSignal, title: string): Promise<string> {
  let response: Response;
  try {
    response = await fetch("/api/conversations", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ title }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
    });
  } catch {
    throw new Error(signal.aborted ? "ABORTED" : "Could not reach BILLY.");
  }
  if (!response.ok) {
    if (response.status === 401) throw new SessionRequired();
    let message = "Could not start a conversation.";
    try {
      message = bffErrorMessage(await response.json(), message);
    } catch {
      // Keep the default message.
    }
    throw new Error(message);
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new Error("Could not start a conversation.");
  }
  if (body !== null && typeof body === "object" && !Array.isArray(body)) {
    const conversation = (body as Record<string, unknown>)["conversation"];
    if (
      conversation !== null &&
      typeof conversation === "object" &&
      !Array.isArray(conversation) &&
      typeof (conversation as Record<string, unknown>)["id"] === "string" &&
      ((conversation as Record<string, unknown>)["id"] as string) !== ""
    ) {
      return (conversation as Record<string, unknown>)["id"] as string;
    }
  }
  throw new Error("Could not start a conversation.");
}

async function loadHistory(id: string, signal: AbortSignal, beforeSequence?: number) {
  const query = new URLSearchParams({ latest: "true", limit: "50" });
  if (beforeSequence !== undefined) query.set("beforeSequence", String(beforeSequence));
  const response = await fetch(
    "/api/conversations/" + encodeURIComponent(id) + "/messages?" + query.toString(),
    { headers: { Accept: "application/json" }, signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]) },
  );
  if (response.status === 401) throw new SessionRequired();
  const body: unknown = await response.json();
  if (!response.ok) throw new Error(bffErrorMessage(body, "Could not load messages."));
  if (body === null || typeof body !== "object" || !("messages" in body) || !Array.isArray(body.messages)) {
    throw new Error("Saved history could not be read.");
  }
  const record = body as Record<string, unknown>;
  const page = record["page"];
  const pageRecord = page && typeof page === "object" && !Array.isArray(page) ? page as Record<string, unknown> : null;
  const next = pageRecord?.["nextBeforeSequence"];
  if (typeof record["hasMore"] !== "boolean" || typeof pageRecord?.["limit"] !== "number" ||
    (record["hasMore"] ? typeof next !== "number" || !Number.isSafeInteger(next) || next < 1
      : next !== null)) throw new Error("Saved history page metadata was invalid.");
  return { messages: toChatMessages(body), hasMore: record["hasMore"],
    page: { limit: pageRecord["limit"], nextBeforeSequence: next as number | null } };
}

const chatTransport = {
  create: createConversation,
  history: loadHistory,
  complete: (input: Parameters<typeof runCompletionStream>[0]) => runCompletionStream({
    ...input,
    signal: AbortSignal.any([...(input.signal ? [input.signal] : []), AbortSignal.timeout(125_000)]),
  }),
};
async function revokeProductSession(signal: AbortSignal, identity: boolean) {
  const response = await fetch(identity ? "/api/auth/sign-out" : "/api/dev-session", {
    method: identity ? "POST" : "DELETE",
    signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
  });
  // The endpoint returns 401 when there is already no valid session to revoke.
  if (response.status === 401) return;
  if (!response.ok) throw new Error("Sign-out could not be confirmed.");
  const body: unknown = await response.json();
  if (!body || typeof body !== "object" || !("ok" in body) || body.ok !== true) {
    throw new Error("Sign-out could not be confirmed.");
  }
}

export function ChatShell({ identity = false }: { identity?: boolean }) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState<SettingsSection | null>(null);
  const settingsOpener = useRef<HTMLElement | null>(null);

  const [models, setModels] = useState<readonly PublicModel[]>([]);
  const [modelsStatus, setModelsStatus] = useState<ModelPickerStatus>("loading");
  const [modelsError, setModelsError] = useState<string | undefined>(undefined);
  const [selectedModelId, setSelectedModelId] = useState<string | null>(null);

  const [conversations, setConversations] = useState<readonly PublicConversation[]>([]);
  const [convListStatus, setConvListStatus] =
    useState<ConversationListStatus>("loading");
  const [convListError, setConvListError] = useState<string | undefined>(undefined);
  const [convHasMore, setConvHasMore] = useState(false);
  const [convPageLoading, setConvPageLoading] = useState(false);
  const [convPageError, setConvPageError] = useState<string | undefined>();
  const conversationCursorRef = useRef<string | null>(null);
  const seenConversationCursors = useRef(new Set<string>());
  const conversationPageBusyRef = useRef(false);
  const conversationListGeneration = useRef(0);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedConversation, setSelectedConversation] = useState<PublicConversation | null>(null);
  const [pendingConversationId, setPendingConversationId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [renameTarget, setRenameTarget] = useState<PublicConversation | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [renameSaving, setRenameSaving] = useState(false);
  const [renameError, setRenameError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<PublicConversation | null>(null);
  const [deletePending, setDeletePending] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const [lifecycle] = useState(() => new ChatLifecycle(chatTransport, () => {
    setModels([]);
    setModelsStatus("loading");
    setModelsError(undefined);
    setSelectedModelId(null);
    setConversations([]);
    setConvListStatus("loading");
    setConvListError(undefined);
    setConvHasMore(false);
    conversationCursorRef.current = null;
    seenConversationCursors.current.clear();
    conversationListGeneration.current += 1;
    conversationPageBusyRef.current = false;
    setConvPageLoading(false);
    setConvPageError(undefined);
    setSearchQuery("");
    setSelectedConversation(null);
    setPendingConversationId(null);
    setActionError(null);
    setRenameTarget(null);
    setRenameDraft("");
    setRenameSaving(false);
    setRenameError(null);
    setDeleteTarget(null);
    setDeletePending(false);
    setDeleteError(null);
  }));
  const chat = useSyncExternalStore(lifecycle.subscribe, lifecycle.getSnapshot, lifecycle.getSnapshot);
  const { conversationId, messages, error, clearSignal } = chat;
  const sending = isSending(chat.phase);
  const welcome = chat.phase === "idle" && conversationId === null && messages.length === 0;
  const activity = {
    preparing: "Preparing conversation…",
    waiting: "Waiting for BILLY…",
    streaming: "BILLY is responding…",
    reconciling: "Checking saved history…",
  } as Partial<Record<typeof chat.phase, string>>;
  const shellRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const shell = shellRef.current;
    const viewport = window.visualViewport;
    if (!shell || !viewport) return;
    function resize() {
      if (!shell || !viewport) return;
      if (viewport.scale === 1 && viewport.height < window.innerHeight - 1) {
        shell.style.setProperty("--billy-visible-height", viewport.height + "px");
      } else {
        shell.style.removeProperty("--billy-visible-height");
      }
    }
    resize();
    viewport.addEventListener("resize", resize);
    return () => viewport.removeEventListener("resize", resize);
  }, []);
  const authed = chat.session === "authenticated";
  const sessionLocked = chat.session === "signing-out" || chat.session === "logout-unconfirmed";
  const sessionStatus = chat.session === "required" ? "login-required" :
    chat.session === "disabled" ? "disabled" : undefined;
  const status: ChatStatus = error !== null ? "error" :
    chat.phase === "waiting" || chat.phase === "preparing" ? "loading" : "idle";
  const sidebar = useSidebarCollapse();
  const { collapseButtonRef, expandButtonRef } = sidebar;
  const closeMobileDrawer = useCallback(() => {
    setMobileOpen(false);
    requestAnimationFrame(() => {
      if (matchMedia("(min-width: 48rem)").matches) {
        (collapseButtonRef.current ?? expandButtonRef.current)?.focus();
      } else {
        menuButtonRef.current?.focus();
      }
    });
  }, [collapseButtonRef, expandButtonRef]);

  // Header actions belong to a persisted conversation, so they appear only
  // once the list carries the active conversation.
  const activeConversation =
    conversations.find((conversation) => conversation.id === conversationId) ??
    (selectedConversation?.id === conversationId ? selectedConversation : null);
  const activeConversationTitle = activeConversation?.title ?? chat.createdTitle ?? "New chat";

  const visibleConversations = filterConversations(conversations, searchQuery);

  const loadModels = useCallback(async () => {
    if (!lifecycle.canReadProtected()) return;
    const owner = lifecycle.begin("models");
    setModelsStatus("loading");
    setModelsError(undefined);
    try {
      const response = await fetch("/api/models", {
        headers: { Accept: "application/json" },
        signal: AbortSignal.any([owner.signal, AbortSignal.timeout(15_000)]),
      });
      if (!lifecycle.acceptResourceResponse("models", owner, response.status)) return;
      const body: unknown = await response.json();
      if (!lifecycle.owns("models", owner)) return;
      if (!response.ok) throw new Error(bffErrorMessage(body, "Could not load models."));
      const list = toModelList(body);
      setModels(list);
      setModelsStatus("ready");
      setSelectedModelId((previous) =>
        list.some((model) => model.id === previous && isModelSelectable(model))
          ? previous : (list.find(isModelSelectable)?.id ?? null));
    } catch (error) {
      if (!lifecycle.owns("models", owner)) return;
      setModels([]);
      setSelectedModelId(null);
      setModelsStatus("error");
      setModelsError(error instanceof Error ? error.message : "Could not load models.");
    } finally {
      lifecycle.finish("models", owner);
    }
  }, [lifecycle]);

  const loadConversations = useCallback(async (background = false, append = false) => {
    if (!lifecycle.canReadProtected() || lifecycle.busy("mutation") || (append && conversationPageBusyRef.current)) return;
    const generation = append ? conversationListGeneration.current : ++conversationListGeneration.current;
    const cursor = append ? conversationCursorRef.current : null;
    if (append && cursor === null) return;
    conversationPageBusyRef.current = true;
    const owner = lifecycle.begin("conversations");
    if (append) setConvPageLoading(true);
    else {
      conversationCursorRef.current = null;
      seenConversationCursors.current.clear();
      setConvHasMore(false);
      setConvPageLoading(false);
      if (!background) setConvListStatus("loading");
    }
    setConvListError(undefined);
    setConvPageError(undefined);
    try {
      const query = new URLSearchParams({ limit: "20" });
      if (cursor) query.set("cursor", cursor);
      const response = await fetch(`/api/conversations?${query.toString()}`, {
        headers: { Accept: "application/json" },
        signal: AbortSignal.any([owner.signal, AbortSignal.timeout(15_000)]),
      });
      if (!lifecycle.acceptResourceResponse("conversations", owner, response.status)) return;
      const body: unknown = await response.json();
      if (!lifecycle.owns("conversations", owner) || generation !== conversationListGeneration.current) return;
      if (!response.ok) throw new Error(bffErrorMessage(body, "Could not load conversations."));
      const list = toConversationList(body);
      if (list.nextCursor !== null && seenConversationCursors.current.has(list.nextCursor)) {
        throw new Error("Conversation history returned a repeated continuation.");
      }
      setConversations((previous) => mergeConversationPages(append ? previous : [], list.conversations));
      const selected = list.conversations.find((conversation) => conversation.id === lifecycle.getSnapshot().conversationId);
      if (selected) setSelectedConversation(selected);
      conversationCursorRef.current = list.nextCursor;
      if (list.nextCursor !== null) seenConversationCursors.current.add(list.nextCursor);
      setConvHasMore(list.hasMore);
      setConvListStatus("ready");
    } catch (error) {
      if (!lifecycle.owns("conversations", owner) || generation !== conversationListGeneration.current) return;
      if (!background) setConvListStatus("error");
      if (append) setConvPageError(error instanceof Error ? error.message : "Could not load more conversations.");
      else setConvListError(error instanceof Error ? error.message : "Could not load conversations.");
    } finally {
      lifecycle.finish("conversations", owner);
      if (generation === conversationListGeneration.current) {
        conversationPageBusyRef.current = false;
        if (append) setConvPageLoading(false);
      }
    }
  }, [lifecycle]);

  function invalidateConversationPageChain() {
    conversationListGeneration.current += 1;
    conversationCursorRef.current = null;
    seenConversationCursors.current.clear();
    conversationPageBusyRef.current = false;
    setConvHasMore(false);
    setConvPageLoading(false);
    setConvPageError(undefined);
  }

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadModels();
    void loadConversations();
    return lifecycle.dispose;
  }, [lifecycle, loadModels, loadConversations]);

  function handleSelectConversation(id: string) {
    if (isSending(lifecycle.getSnapshot().phase) || lifecycle.getSnapshot().session !== "authenticated") return;
    if (mobileOpen) closeMobileDrawer();
    setSelectedConversation((previous) => conversations.find((conversation) => conversation.id === id) ??
      (previous?.id === id ? previous : null));
    void lifecycle.select(id);
  }

  function handleSend(text: string) {
    const model = models.find((item) => item.id === selectedModelId && isModelSelectable(item));
    if (model) void lifecycle.send(text, model.id, model.displayName, () => { void loadConversations(true); });
  }

  function handleNewChat() {
    lifecycle.reset();
    setSelectedConversation(null);
    if (mobileOpen) closeMobileDrawer();
  }

  function handleSignOut() {
    void lifecycle.signOut((signal) => revokeProductSession(signal, identity));
  }

  function openSettings(section: SettingsSection, signOut = false) {
    settingsOpener.current = mobileOpen
      ? menuButtonRef.current
      : document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (mobileOpen) setMobileOpen(false);
    setSettingsSection(section);
    if (signOut) handleSignOut();
  }

  function closeSettings() {
    setSettingsSection(null);
    requestAnimationFrame(() => {
      const opener = settingsOpener.current;
      if (opener?.isConnected && opener.getClientRects().length > 0) {
        opener.focus({ preventScroll: true });
      } else {
        const fallback = matchMedia("(min-width: 48rem)").matches
          ? collapseButtonRef.current ?? expandButtonRef.current : menuButtonRef.current;
        fallback?.focus({ preventScroll: true });
      }
    });
  }

  const onShortcut = useEffectEvent((event: KeyboardEvent) => {
    const target = event.target instanceof Element ? event.target : null;
    const desktop = matchMedia("(min-width: 48rem)").matches;
    const action = matchChatShortcut(event, {
      mac: isMacPlatform(),
      editable: !!target?.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"]'),
      overlay: !!document.querySelector('dialog[open], [role="menu"]'),
      desktop,
    });
    if (!action || sessionLocked) return;
    event.preventDefault();
    if (action === "new-chat") handleNewChat();
    else if (action === "sidebar") {
      if (sidebar.collapsed) sidebar.expand();
      else sidebar.collapse();
    } else if (desktop) {
      if (sidebar.collapsed) sidebar.expand("search");
      else sidebar.searchInputRef.current?.focus();
    } else {
      setMobileOpen(true);
      requestAnimationFrame(() => sidebar.mobileSearchRef.current?.focus());
    }
  });

  useEffect(() => {
    const listener = (event: KeyboardEvent) => onShortcut(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);

  async function handleTogglePin(conversation: PublicConversation) {
    if (lifecycle.getSnapshot().session !== "authenticated" || lifecycle.busy("mutation")) return;
    if (pendingConversationId !== null) {
      return;
    }
    const pinned = !conversation.pinned;
    setActionError(null);
    setPendingConversationId(conversation.id);
    // Optimistic so the row changes section immediately; the server copy
    // replaces it on success and the optimistic flag is reverted on failure.
    setConversations((previous) =>
      previous.map((item) => (item.id === conversation.id ? { ...item, pinned } : item)),
    );
    lifecycle.cancel("conversations");
    invalidateConversationPageChain();
    const owner = lifecycle.begin("mutation");
    try {
      const payload = await requestConversationMutation("PATCH", conversation.id, owner.signal, {
        pinned,
      });
      if (!lifecycle.owns("mutation", owner)) return;
      const updated = toConversationEntry(
        (payload as Record<string, unknown> | null)?.["conversation"],
      );
      if (updated === null) {
        throw new Error("The pin state could not be confirmed.");
      }
      setConversations((previous) => replaceConversation(previous, updated));
      setSelectedConversation((previous) => previous?.id === updated.id ? updated : previous);
    } catch (error) {
      if (!lifecycle.owns("mutation", owner)) return;
      if (error instanceof SessionRequired) {
        lifecycle.changeSession("required");
        return;
      }
      setConversations((previous) =>
        previous.map((item) =>
          item.id === conversation.id ? { ...item, pinned: conversation.pinned } : item,
        ),
      );
      setActionError(
        error instanceof Error ? error.message : "Could not update the pinned state.",
      );
    } finally {
      if (lifecycle.owns("mutation", owner)) {
        lifecycle.finish("mutation", owner);
        void loadConversations(true);
        setPendingConversationId(null);
      }
    }
  }

  function openRename(conversation: PublicConversation) {
    setRenameTarget(conversation);
    setRenameDraft(conversation.title ?? "");
    setRenameError(null);
    setActionError(null);
  }

  async function handleRenameSave() {
    if (lifecycle.getSnapshot().session !== "authenticated" || lifecycle.busy("mutation")) return;
    const target = renameTarget;
    if (target === null || renameSaving) {
      return;
    }
    const title = renameDraft.trim();
    if (title === "") {
      setRenameError("Enter a title.");
      return;
    }
    setRenameSaving(true);
    setRenameError(null);
    lifecycle.cancel("conversations");
    invalidateConversationPageChain();
    const owner = lifecycle.begin("mutation");
    try {
      const payload = await requestConversationMutation("PATCH", target.id, owner.signal, { title });
      if (!lifecycle.owns("mutation", owner)) return;
      const updated = toConversationEntry(
        (payload as Record<string, unknown> | null)?.["conversation"],
      );
      if (updated === null) {
        throw new Error("The new title could not be confirmed.");
      }
      setConversations((previous) => replaceConversation(previous, updated));
      setSelectedConversation((previous) => previous?.id === updated.id ? updated : previous);
      setRenameTarget(null);
    } catch (error) {
      if (!lifecycle.owns("mutation", owner)) return;
      if (error instanceof SessionRequired) {
        lifecycle.changeSession("required");
        return;
      }
      // The dialog stays open with the draft; the original title is intact.
      setRenameError(
        error instanceof Error ? error.message : "Could not rename the conversation.",
      );
    } finally {
      if (lifecycle.owns("mutation", owner)) {
        lifecycle.finish("mutation", owner);
        void loadConversations(true);
        setRenameSaving(false);
      }
    }
  }

  function openDelete(conversation: PublicConversation) {
    setDeleteTarget(conversation);
    setDeleteError(null);
    setActionError(null);
  }

  async function handleDeleteConfirm() {
    if (lifecycle.getSnapshot().session !== "authenticated" || lifecycle.busy("mutation")) return;
    const target = deleteTarget;
    if (target === null || deletePending) {
      return;
    }
    setDeletePending(true);
    setDeleteError(null);
    lifecycle.cancel("conversations");
    invalidateConversationPageChain();
    const owner = lifecycle.begin("mutation");
    try {
      await requestConversationMutation("DELETE", target.id, owner.signal);
      if (!lifecycle.owns("mutation", owner)) return;
      setConversations((previous) => previous.filter((item) => item.id !== target.id));
      setDeleteTarget(null);
      if (lifecycle.getSnapshot().conversationId === target.id) {
        lifecycle.reset();
        setSelectedConversation(null);
      }
    } catch (error) {
      if (!lifecycle.owns("mutation", owner)) return;
      if (error instanceof SessionRequired) {
        lifecycle.changeSession("required");
        return;
      }
      setDeleteError(
        error instanceof Error ? error.message : "Could not delete the conversation.",
      );
    } finally {
      if (lifecycle.owns("mutation", owner)) {
        lifecycle.finish("mutation", owner);
        void loadConversations(true);
        setDeletePending(false);
      }
    }
  }

  const canSend = authed && !sending && !chat.earlierLoading && selectedModelId !== null &&
    chat.phase !== "history-loading" && chat.phase !== "history-failed";
  const sendReason = chat.phase === "reconciling" ? "Checking saved history…"
    : sending ? "BILLY is responding…"
    : chat.phase === "history-loading" ? "Loading conversation…"
    : chat.earlierLoading ? "Loading earlier messages…"
    : chat.phase === "history-failed" ? "Reopen this conversation or start a new chat."
    : chat.session === "disabled" ? "Chat is unavailable in this environment."
    : chat.session === "checking" ? "Waiting for session verification."
    : sessionLocked ? "Sign-out is pending. Chat is paused."
    : !authed ? "Sign in to enable sending."
    : selectedModelId === null ? "No selectable model available." : "";

  return (
    <div ref={shellRef} className="billy-shell billy-chat-shell flex min-w-0 overflow-hidden bg-canvas text-primary-text">
      <a href="#billy-chat" className="sr-only focus:not-sr-only focus:absolute focus:start-3 focus:top-3 focus:z-50 focus:rounded-lg focus:bg-surface focus:px-3 focus:py-2 billy-focus">
        Skip to chat
      </a>
      <Sidebar
        mobileOpen={mobileOpen}
        collapsed={sidebar.collapsed}
        onCollapse={sidebar.collapse}
        collapseButtonRef={sidebar.collapseButtonRef}
        expandButtonRef={sidebar.expandButtonRef}
        searchInputRef={sidebar.searchInputRef}
        historyNavRef={sidebar.historyNavRef}
        onExpand={sidebar.expand}
        mobileSearchRef={sidebar.mobileSearchRef}
        renderAccount={(rail) => <AccountMenu session={chat.session} rail={rail} onOpen={openSettings} />}
        onCloseMobile={closeMobileDrawer}
        onNewChat={handleNewChat}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        authed={authed}
        conversationsSection={sessionLocked ? null :
          <div>
            <ConversationList
              status={sessionStatus ?? convListStatus}
              searching={searchQuery.trim() !== ""}
              conversations={visibleConversations}
              activeId={conversationId}
              hasMore={convHasMore}
              pageLoading={convPageLoading}
              pageError={convPageError}
              onLoadMore={() => { void loadConversations(false, true); }}
              onRefresh={() => { void loadConversations(); }}
              errorMessage={convListError}
              pendingId={pendingConversationId}
              onSelect={(id) => void handleSelectConversation(id)}
              onRename={openRename}
              onDelete={openDelete}
              onTogglePin={handleTogglePin}
            />
            {actionError !== null ? (
              <p role="alert" className="px-3 pt-3 text-xs text-danger">
                {actionError}
              </p>
            ) : null}
          </div>
        }
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <ChatHeader
          title={activeConversationTitle}
          mobileOpen={mobileOpen}
          menuButtonRef={menuButtonRef}
          onOpenMenu={() => setMobileOpen(true)}
          onNewChat={handleNewChat}
          modelPicker={sessionLocked ? null :
            <ModelPicker
              variant="compact"
              status={sessionStatus ?? modelsStatus}
              models={models}
              selectedId={selectedModelId}
              errorMessage={modelsError}
              onRetry={() => { void loadModels(); }}
              onSelect={setSelectedModelId}
            />
          }
          actions={activeConversation === null ? null : (
            <ConversationMenu
                label="Conversation actions"
                triggerClassName="billy-nav-button inline-flex items-center size-11 justify-center"
                items={[
                  {
                    key: "pin",
                    label: activeConversation.pinned ? "Unpin chat" : "Pin chat",
                    onSelect: () => void handleTogglePin(activeConversation),
                  },
                  {
                    key: "rename",
                    label: "Rename chat",
                    onSelect: () => openRename(activeConversation),
                  },
                  {
                    key: "delete",
                    label: "Delete chat",
                    destructive: true,
                    onSelect: () => openDelete(activeConversation),
                  },
                ]}
              />
          )}
        />

        {chat.session === "required" ? (
          <DevLogin
            onSuccess={() => {
              lifecycle.changeSession("checking");
              void loadModels();
              void loadConversations();
            }}
          />
        ) : null}

        {sessionLocked ? (
          <div className="flex flex-wrap items-center gap-3 border-b border-divider px-4 py-2 text-sm text-secondary-text">
            <p role={chat.session === "signing-out" ? "status" : "alert"}>
              {chat.session === "signing-out" ? "Signing out…" : "Sign-out could not be confirmed. Chat is paused."}
            </p>
            {chat.session === "logout-unconfirmed" ? (
              <button type="button" className="billy-control text-xs" onClick={handleSignOut}>Retry sign-out</button>
            ) : null}
          </div>
        ) : null}

        <main id="billy-chat" tabIndex={-1} className="billy-focus flex min-h-0 min-w-0 flex-1 flex-col">
          {welcome ? null : (
            <MessageList
              messages={messages}
              conversationId={conversationId}
              status={status}
              activity={activity[chat.phase]}
              announcement={chat.phase === "completed" ? "Response complete." : undefined}
              historyLoading={chat.phase === "history-loading"}
              onRetryHistory={chat.phase === "history-failed" && conversationId !== null ? () => handleSelectConversation(conversationId) : undefined}
              error={error}
              earlierAvailable={chat.earlierCursor !== null}
              earlierLoading={chat.earlierLoading}
              earlierDisabled={sending}
              earlierError={chat.earlierError}
              onLoadEarlier={() => { void lifecycle.loadEarlier(); }}
            />
          )}
          <Composer
            welcome={welcome}
            disabled={!canSend}
            disabledReason={sendReason}
            onSend={handleSend}
            onStop={canStopGeneration(chat.phase) ? () => { void lifecycle.stop(); } : undefined}
            clearSignal={clearSignal}
          />
        </main>
      </div>

      <SettingsDialog section={settingsSection} session={chat.session} onNavigate={setSettingsSection}
        onClose={closeSettings} onSignOut={handleSignOut} />

      <RenameDialog
        open={renameTarget !== null}
        value={renameDraft}
        saving={renameSaving}
        error={renameError}
        onChange={setRenameDraft}
        onSave={() => void handleRenameSave()}
        onCancel={() => setRenameTarget(null)}
      />
      <DeleteDialog
        open={deleteTarget !== null}
        conversationTitle={deleteTarget === null ? "" : conversationTitle(deleteTarget)}
        pending={deletePending}
        error={deleteError}
        onConfirm={() => void handleDeleteConfirm()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
