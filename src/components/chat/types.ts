export type ChatRole = "user" | "assistant";

export interface ChatMessage {
  readonly id: string;
  readonly role: ChatRole;
  readonly content: string;
  readonly persistence?: "pending" | "not-sent" | "unconfirmed" | "interrupted" | undefined;
  /**
   * True while a streamed assistant reply is still arriving. Cleared on
   * terminal `finish`; a failed stream keeps partial text with the flag
   * cleared and an error shown separately.
   */
  readonly isStreaming?: boolean | undefined;
  /**
   * Display attribution, present only when actually known (live turns).
   * History entries omit it rather than fabricating a model or timestamp.
   */
  readonly model?: string | undefined;
  readonly timestamp?: string | undefined;
  readonly conversationId?: string | undefined;
  readonly turnId?: string | undefined;
  readonly sequenceNumber?: number | undefined;
  readonly completionId?: string | undefined;
  readonly finishReason?: "stop" | "length" | "tool_calls" | "content_filter" | "error" | "cancelled" | undefined;
  readonly usage?: import("./token-usage.ts").ConfirmedTokenUsage | undefined;
}

export type ChatStatus = "idle" | "loading" | "error";

export interface ChatErrorInfo {
  readonly code: string;
  readonly message: string;
}
