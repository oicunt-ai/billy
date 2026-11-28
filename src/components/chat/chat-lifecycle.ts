import type { CompletionOutcome, RunCompletionInput } from "./chat-client.ts";
import type { ChatErrorInfo, ChatMessage } from "./types.ts";

type Session = "checking" | "authenticated" | "required" | "disabled";
type Phase = "idle" | "history-loading" | "history-failed" | "preparing" | "waiting" |
  "streaming" | "completed" | "reconciling" | "interrupted" | "failed";
type RequestKey = "transcript" | "models" | "conversations" | "mutation";

export interface HistoryPage {
  messages: readonly ChatMessage[];
  hasMore: boolean;
}

interface ChatSnapshot {
  session: Session;
  phase: Phase;
  conversationId: string | null;
  messages: readonly ChatMessage[];
  error: ChatErrorInfo | null;
  truncated: boolean;
  clearSignal: number;
}

interface ChatTransport {
  create(signal: AbortSignal): Promise<string>;
  history(id: string, signal: AbortSignal): Promise<HistoryPage>;
  complete(input: RunCompletionInput): Promise<CompletionOutcome>;
}

export class SessionRequired extends Error {}

const initial: ChatSnapshot = {
  session: "checking", phase: "idle", conversationId: null, messages: [],
  error: null, truncated: false, clearSignal: 0,
};

export function isSending(phase: Phase) {
  return phase === "preparing" || phase === "waiting" || phase === "streaming" || phase === "reconciling";
}

function sameText(left: ChatMessage, right: ChatMessage | undefined) {
  return right !== undefined && left.role === right.role && left.content === right.content;
}

export class ChatLifecycle {
  private state = initial;
  private readonly requests = new Map<RequestKey, AbortController>();
  private readonly listeners = new Set<() => void>();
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
    if (this.owns(key, controller)) this.requests.delete(key);
  }

  cancel(key: RequestKey) {
    const controller = this.requests.get(key);
    this.requests.delete(key);
    controller?.abort();
  }

  dispose = () => {
    for (const key of this.requests.keys()) this.cancel(key);
  };

  changeSession(session: Exclude<Session, "authenticated">) {
    this.dispose();
    this.clearSessionData();
    this.update({ ...initial, session, clearSignal: this.state.clearSignal + 1 });
  }

  acceptResourceResponse(key: "models" | "conversations", owner: AbortController, status: number) {
    if (!this.owns(key, owner)) return false;
    if (status === 401 || status === 404) {
      this.changeSession(status === 401 ? "required" : "disabled");
      return false;
    }
    if (status >= 200 && status < 300 && this.state.session === "checking") {
      this.update({ session: "authenticated" });
    }
    return true;
  }

  reset() {
    this.cancel("transcript");
    this.update({
      phase: "idle", conversationId: null, messages: [], error: null, truncated: false,
      clearSignal: this.state.clearSignal + 1,
    });
  }

  async select(id: string) {
    if (isSending(this.state.phase) || this.state.session !== "authenticated") return;
    const owner = this.begin("transcript");
    this.update({ phase: "history-loading", conversationId: id, messages: [], error: null, truncated: false });
    try {
      const history = await this.transport.history(id, owner.signal);
      if (!this.owns("transcript", owner)) return;
      this.update({ phase: "idle", messages: history.messages, truncated: history.hasMore });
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
      this.state.phase !== "history-failed";
  }

  async send(text: string, model: string, modelName: string, refreshConversations: () => void) {
    const content = text.trim();
    if (!content || !this.canSend()) return;
    const owner = this.begin("transcript");
    const owns = () => this.owns("transcript", owner);
    const previousMessages = this.state.messages;
    const baseline = previousMessages.filter((message) => message.persistence === undefined);
    const user: ChatMessage = { id: crypto.randomUUID(), role: "user", content, persistence: "pending" };
    const assistant: ChatMessage = {
      id: crypto.randomUUID(), role: "assistant", content: "", model: modelName,
      timestamp: new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }),
      persistence: "pending", isStreaming: true,
    };
    let reply = assistant;
    let id = this.state.conversationId;
    this.update({
      phase: id === null ? "preparing" : "waiting", error: null,
      messages: [...this.state.messages, user], clearSignal: this.state.clearSignal + 1,
    });

    try {
      if (id === null) {
        try {
          id = await this.transport.create(owner.signal);
        } catch (error) {
          if (!owns()) return;
          if (error instanceof SessionRequired) this.changeSession("required");
          else {
            this.update({
              phase: "failed",
              messages: [...this.state.messages.slice(0, -1), { ...user, persistence: "not-sent" }],
              error: {
                code: "CREATE_FAILED",
                message: error instanceof Error ? error.message : "Could not start a conversation.",
              },
            });
            refreshConversations();
          }
          return;
        }
        if (!owns()) return;
        this.update({ conversationId: id, phase: "waiting" });
        refreshConversations();
      }

      let outcome: CompletionOutcome;
      try {
        outcome = await this.transport.complete({
          body: { conversationId: id, model, message: content },
          signal: owner.signal,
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
        this.update({
          phase: "completed",
          messages: this.state.messages.map((message) =>
            message.id === user.id || message.id === reply.id
              ? { ...message, persistence: undefined, isStreaming: false } : message),
        });
        return;
      }
      if (outcome.code === "AUTH_REQUIRED") {
        this.changeSession("required");
        return;
      }

      const phase = ["ABORTED", "STREAM_INTERRUPTED", "STREAM_FAILED", "STREAM_PROTOCOL_ERROR", "CONNECTION_FAILED"]
        .includes(outcome.code) ? "interrupted" : "failed";
      const local: ChatMessage[] = [{ ...user, persistence: "unconfirmed" }];
      if (reply !== assistant) local.push({ ...reply, persistence: "interrupted", isStreaming: false });
      this.update({ phase: "reconciling", messages: [...previousMessages, ...local], error: outcome });
      try {
        const history = await this.transport.history(id, owner.signal);
        if (!owns()) return;
        const offset = baseline.length;
        // De-duplicate only a matching newly visible turn in a complete transcript.
        // The history API does not identify which completion produced that turn.
        const nextReply = history.messages[offset + 1];
        const reflected = !this.state.truncated && !history.hasMore &&
          baseline.every((message, index) => sameText(message, history.messages[index])) &&
          sameText(user, history.messages[offset]) && nextReply?.role === "assistant" &&
          nextReply.content.startsWith(reply.content);
        this.update({
          phase, truncated: history.hasMore,
          messages: reflected ? history.messages : [...history.messages, ...local],
          error: { code: outcome.code, message: outcome.message + (history.hasMore
            ? " Saved history is incomplete, so BILLY could not confirm this turn."
            : " Saved history was refreshed.") },
        });
      } catch (error) {
        if (!owns()) return;
        if (error instanceof SessionRequired) this.changeSession("required");
        else this.update({
          phase,
          error: { code: outcome.code, message: outcome.message + " BILLY could not refresh saved history." },
        });
      }
    } finally {
      this.finish("transcript", owner);
    }
  }
}
