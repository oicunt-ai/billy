import type { CompletionOutcome, PublicStreamEvent, RunCompletionInput } from "./chat-client.ts";
import type { ChatErrorInfo, ChatMessage } from "./types.ts";
import { deriveConversationTitle } from "./conversation-title.ts";
import { confirmedTokenUsage } from "./token-usage.ts";

export type Session = "checking" | "authenticated" | "required" | "denied" | "unavailable" | "disabled" | "signing-out" | "logout-unconfirmed";
type Phase = "idle" | "history-loading" | "history-failed" | "preparing" | "waiting" |
  "streaming" | "completed" | "reconciling" | "interrupted" | "failed";
type RequestKey = "transcript" | "older" | "models" | "conversations" | "mutation" | "logout";

export interface HistoryPage {
  messages: readonly ChatMessage[];
  hasMore: boolean;
  page?: { limit: number; nextBeforeSequence: number | null };
}

interface ChatSnapshot {
  session: Session;
  phase: Phase;
  conversationId: string | null;
  createdTitle: string | null;
  messages: readonly ChatMessage[];
  error: ChatErrorInfo | null;
  truncated: boolean;
  earlierCursor: number | null;
  earlierLoading: boolean;
  earlierError: string | null;
  clearSignal: number;
}

interface ChatTransport {
  create(signal: AbortSignal, title: string): Promise<string>;
  history(id: string, signal: AbortSignal, beforeSequence?: number): Promise<HistoryPage>;
  complete(input: RunCompletionInput): Promise<CompletionOutcome>;
}

export class SessionRequired extends Error {}

const initial: ChatSnapshot = {
  session: "checking", phase: "idle", conversationId: null, createdTitle: null, messages: [],
  error: null, truncated: false, earlierCursor: null, earlierLoading: false, earlierError: null, clearSignal: 0,
};

export function isSending(phase: Phase) {
  return canStopGeneration(phase) || phase === "reconciling";
}

export function canStopGeneration(phase: Phase) {
  return phase === "preparing" || phase === "waiting" || phase === "streaming";
}

export function mergePersistedMessages(existing: readonly ChatMessage[], incoming: readonly ChatMessage[]) {
  const byId = new Map(existing.map((message) => [message.id, message]));
  for (const message of incoming) byId.set(message.id, message);
  return [...byId.values()].map((message, index) => ({ message, index }))
    .sort((a, b) => {
      const left = a.message.sequenceNumber;
      const right = b.message.sequenceNumber;
      if (left !== undefined && right !== undefined) return left - right;
      if (left !== undefined) return -1;
      if (right !== undefined) return 1;
      return a.index - b.index;
    }).map(({ message }) => message);
}

export class ChatLifecycle {
  private state = initial;
  private readonly requests = new Map<RequestKey, AbortController>();
  private readonly listeners = new Set<() => void>();
  private stopOwnedTurn: (() => Promise<void>) | null = null;
  private readonly transport: ChatTransport;
  private readonly clearSessionData: () => void;

  constructor(transport: ChatTransport, clearSessionData: () => void) {
    this.transport = transport;
    this.clearSessionData = clearSessionData;
  }

  getSnapshot = () => this.state;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  private update(patch: Partial<ChatSnapshot>) {
    this.state = { ...this.state, ...patch };
    this.notify();
  }

  private notify() {
    for (const listener of this.listeners) listener();
  }

  begin(key: RequestKey) {
    this.cancel(key);
    const controller = new AbortController();
    this.requests.set(key, controller);
    return controller;
  }

  owns(key: RequestKey, controller: AbortController) {
    return this.requests.get(key) === controller && !controller.signal.aborted;
  }

  busy(key: RequestKey) {
    return this.requests.has(key);
  }

  finish(key: RequestKey, controller: AbortController) {
    if (!this.owns(key, controller)) return;
    this.requests.delete(key);
    if (key === "transcript") this.stopOwnedTurn = null;
  }

  cancel(key: RequestKey) {
    const controller = this.requests.get(key);
    this.requests.delete(key);
    if (key === "transcript") this.stopOwnedTurn = null;
    controller?.abort();
  }

  dispose = () => {
    for (const key of this.requests.keys()) this.cancel(key);
  };

  changeSession(session: Exclude<Session, "authenticated">) {
    this.state = { ...initial, session, clearSignal: this.state.clearSignal + 1 };
    this.dispose();
    this.clearSessionData();
    this.notify();
  }

  acceptResourceResponse(key: "models" | "conversations", owner: AbortController, status: number) {
    if (!this.owns(key, owner) || !this.canReadProtected()) return false;
    if (status === 401 || status === 404) {
      this.changeSession(status === 401 ? "required" : "disabled");
      return false;
    }
    if (status >= 200 && status < 300 && this.state.session === "checking") {
      this.update({ session: "authenticated" });
    }
    return true;
  }

  markAuthenticated() {
    if (this.state.session === "checking" || this.state.session === "unavailable" || this.state.session === "denied") {
      this.update({ session: "authenticated" });
    }
  }

  beginSessionCheck() {
    if (this.state.session === "authenticated") this.update({ session: "checking" });
  }

  canReadProtected() {
    return this.state.session === "authenticated" || this.state.session === "checking";
  }

  async signOut(revoke: (signal: AbortSignal) => Promise<void>) {
    if (this.state.session !== "authenticated" && this.state.session !== "logout-unconfirmed") return;
    this.changeSession("signing-out");
    const owner = this.begin("logout");
    try {
      await revoke(owner.signal);
      if (this.owns("logout", owner)) this.changeSession("required");
    } catch {
      if (this.owns("logout", owner)) this.changeSession("logout-unconfirmed");
    }
  }

  reset() {
    this.cancel("transcript");
    this.cancel("older");
    this.update({
      phase: "idle", conversationId: null, createdTitle: null, messages: [], error: null, truncated: false,
      earlierCursor: null, earlierLoading: false, earlierError: null,
      clearSignal: this.state.clearSignal + 1,
    });
  }

  async select(id: string) {
    if (isSending(this.state.phase) || this.state.session !== "authenticated") return;
    const owner = this.begin("transcript");
    this.cancel("older");
    this.update({ phase: "history-loading", conversationId: id, createdTitle: null, messages: [], error: null, truncated: false,
      earlierCursor: null, earlierLoading: false, earlierError: null });
    try {
      const history = await this.transport.history(id, owner.signal);
      if (!this.owns("transcript", owner)) return;
      this.update({ phase: "idle", messages: history.messages, truncated: history.hasMore,
        earlierCursor: history.page?.nextBeforeSequence ?? null });
    } catch (error) {
      if (!this.owns("transcript", owner)) return;
      if (error instanceof SessionRequired) this.changeSession("required");
      else this.update({ phase: "history-failed", error: {
        code: "HISTORY_FAILED",
        message: error instanceof Error ? error.message : "Could not load messages.",
      } });
    } finally {
      this.finish("transcript", owner);
    }
  }

  canSend() {
    return this.state.session === "authenticated" && !this.busy("transcript") &&
      !this.busy("older") && this.state.phase !== "history-failed";
  }

  canLoadEarlier() {
    return this.state.session === "authenticated" && this.state.conversationId !== null &&
      this.state.earlierCursor !== null && !this.busy("older") && !this.busy("transcript") &&
      !this.busy("mutation");
  }

  async loadEarlier() {
    if (!this.canLoadEarlier()) return;
    const conversationId = this.state.conversationId;
    const cursor = this.state.earlierCursor;
    if (conversationId === null || cursor === null) return;
    const owner = this.begin("older");
    this.update({ earlierLoading: true, earlierError: null });
    try {
      const page = await this.transport.history(conversationId, owner.signal, cursor);
      if (!this.owns("older", owner) || this.state.conversationId !== conversationId) return;
      const next = page.page?.nextBeforeSequence ?? null;
      if (page.hasMore && (next === null || next >= cursor)) {
        throw new Error("History returned an invalid continuation. Retry loading earlier messages.");
      }
      this.update({ messages: mergePersistedMessages(this.state.messages, page.messages),
        earlierCursor: page.hasMore ? next : null, truncated: page.hasMore, earlierError: null });
    } catch (error) {
      if (!this.owns("older", owner)) return;
      if (error instanceof SessionRequired) this.changeSession("required");
      else this.update({ earlierError: error instanceof Error ? error.message : "Could not load earlier messages." });
    } finally {
      if (this.owns("older", owner)) {
        this.finish("older", owner);
        this.update({ earlierLoading: false });
      }
    }
  }

  stop() {
    if (canStopGeneration(this.state.phase)) return this.stopOwnedTurn?.();
  }

  async send(text: string, model: string, modelName: string, refreshConversations: () => void,
    onNotSent?: () => void) {
    const content = text.trim();
    if (!content || !this.canSend()) return;
    const owner = this.begin("transcript");
    const owns = () => this.owns("transcript", owner);
    const previousMessages = this.state.messages;
    const user: ChatMessage = { id: crypto.randomUUID(), role: "user", content, persistence: "pending" };
    const assistant: ChatMessage = {
      id: crypto.randomUUID(), role: "assistant", content: "", model: modelName,
      timestamp: new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }),
      persistence: "pending", isStreaming: true,
    };
    let reply = assistant;
    let id = this.state.conversationId;
    const finishTurn = (finish?: Extract<PublicStreamEvent, { readonly event: "finish" }>) => {
      if (!owns()) return;
      const usage = finish ? confirmedTokenUsage(finish.usage) : null;
      reply = {
        ...reply,
        ...(usage ? { usage } : {}),
        ...(finish ? { finishReason: finish.finishReason as ChatMessage["finishReason"] } : {}),
      };
      this.finish("transcript", owner);
      this.update({
        phase: "completed",
        messages: this.state.messages.map((message) =>
          message.id === user.id || message.id === reply.id
            ? { ...(message.id === reply.id ? reply : message), persistence: undefined, isStreaming: false } : message),
      });
    };
    const reconcile = async (historyOwner: AbortController, conversationId: string, phase: "interrupted" | "failed", error: ChatErrorInfo) => {
      const stillOwned = () => this.owns("transcript", historyOwner);
      const local: ChatMessage[] = [{ ...user, persistence: "unconfirmed" }];
      if (reply !== assistant) local.push({ ...reply, persistence: "interrupted", isStreaming: false });
      this.update({ phase: "reconciling", messages: [...previousMessages, ...local], error });
      try {
        if (!stillOwned()) return;
        const history = await this.transport.history(conversationId, historyOwner.signal);
        if (!stillOwned()) return;
        const recentCursor = history.page?.nextBeforeSequence ?? null;
        const recentIds = new Set(history.messages.map((message) => message.id));
        const overlapsLoadedHistory = previousMessages.some((message) =>
          message.sequenceNumber !== undefined && recentIds.has(message.id));
        const earlierCursor = overlapsLoadedHistory && history.hasMore
          ? this.state.earlierCursor
          : recentCursor;
        this.update({
          phase, truncated: earlierCursor !== null || history.hasMore,
          earlierCursor,
          messages: mergePersistedMessages([...previousMessages, ...local], history.messages),
          error: { code: error.code, message: error.message + (history.hasMore
            ? " Recent saved history was refreshed; BILLY cannot confirm whether the interrupted turn was persisted."
            : " Recent saved history was refreshed; the in-flight server operation could still commit later.") },
        });
      } catch (cause) {
        if (!stillOwned()) return;
        if (cause instanceof SessionRequired) this.changeSession("required");
        else this.update({
          phase,
          error: { code: error.code, message: error.message + " BILLY could not refresh saved history." },
        });
      } finally {
        this.finish("transcript", historyOwner);
      }
    };

    this.stopOwnedTurn = async () => {
      if (!owns()) return;
      if (id === null) {
        this.cancel("transcript");
        this.update({
          phase: "interrupted",
          messages: [...previousMessages, { ...user, persistence: "not-sent" }],
          error: { code: "STOPPED", message: "Stopped before sending the message." },
        });
        // Creation may have committed before the client aborted.
        refreshConversations();
      } else {
        const historyOwner = this.begin("transcript");
        await reconcile(historyOwner, id, "interrupted", {
          code: "STOPPED", message: "Stopped receiving the response.",
        });
      }
    };
    this.update({
      phase: id === null ? "preparing" : "waiting", error: null,
      messages: [...this.state.messages, user], clearSignal: this.state.clearSignal + 1,
    });

    try {
      if (!owns()) return;
      if (id === null) {
        const title = deriveConversationTitle(content);
        try {
          id = await this.transport.create(owner.signal, title);
        } catch (error) {
          if (!owns()) return;
          if (error instanceof SessionRequired) this.changeSession("required");
          else {
            this.update({
              phase: "failed",
              messages: [...this.state.messages.slice(0, -1), { ...user, persistence: "not-sent" }],
              error: {
                code: "CREATE_FAILED",
                message: (error instanceof Error ? error.message : "Could not start a conversation.") +
                  " Your message was not sent. You can copy it from the conversation.",
              },
            });
            onNotSent?.();
            refreshConversations();
          }
          return;
        }
        if (!owns()) return;
        this.update({ conversationId: id, createdTitle: title, phase: "waiting" });
        refreshConversations();
      }

      let outcome: CompletionOutcome;
      try {
        if (!owns()) return;
        outcome = await this.transport.complete({
          body: { conversationId: id, model, message: content },
          signal: owner.signal,
          onFinish: finishTurn,
          onToken: (delta) => {
            if (!owns() || (this.state.phase !== "waiting" && this.state.phase !== "streaming")) return;
            const first = reply === assistant;
            reply = { ...reply, content: reply.content + delta };
            const messages = this.state.messages;
            this.update({ phase: "streaming", messages: first ? [...messages, reply] : [...messages.slice(0, -1), reply] });
          },
        });
      } catch {
        outcome = { ok: false, code: "STREAM_FAILED", message: "The connection was interrupted." };
      }
      if (!owns()) return;
      if (outcome.ok) {
        finishTurn();
        return;
      }
      if (outcome.code === "AUTH_REQUIRED") {
        this.changeSession("required");
        return;
      }

      if (outcome.definitive) {
        this.update({ phase: "failed",
          messages: [...previousMessages, { ...user, persistence: "not-sent" }],
          error: { code: outcome.code, message: outcome.message },
        });
        onNotSent?.();
        this.finish("transcript", owner);
        return;
      }

      const phase = ["ABORTED", "STREAM_INTERRUPTED", "STREAM_FAILED", "STREAM_PROTOCOL_ERROR", "CONNECTION_FAILED"]
        .includes(outcome.code) ? "interrupted" : "failed";
      await reconcile(owner, id, phase, outcome);
    } finally {
      this.finish("transcript", owner);
    }
  }
}
