/**
 * Server-only Platform Gateway client: conversations and completions.
 *
 * Uses the authenticated session bearer for fixed Gateway paths and
 * surfaces safe errors. Completions are single-attempt by
 * construction: no loops, no retries — the backend may already have
 * persisted the turn. Never import this from client components.
 */

import {
  GatewayModelsError,
  resolveGatewayBaseUrl,
  readGatewayCredential,
} from "./gateway-models.ts";
import { messageContentToText, toDisplayRole } from "../components/chat/message-content.ts";
import { MAX_CONVERSATION_TITLE_LENGTH } from "../components/chat/conversation-utils.ts";
import { confirmedTokenUsage, type ConfirmedTokenUsage } from "../components/chat/token-usage.ts";

if (typeof window !== "undefined") {
  throw new Error("src/lib/gateway-chat.ts is server-only");
}

export { GatewayModelsError };

/** Fixed Gateway paths. Never user-controlled. */
export const GATEWAY_CONVERSATIONS_PATH = "/api/v1/ai/conversations";
export const GATEWAY_COMPLETIONS_PATH = "/api/v1/ai/completions";

/**
 * Public OICUNT model identifier shape
 * (platform/packages/contracts/src/ai.ts: OICUNT_MODEL_ID_PATTERN).
 */
export const OICUNT_MODEL_ID_PATTERN =
  /^oicunt\.model\.[a-z0-9][a-z0-9._-]{0,47}$/;

const CONVERSATION_TIMEOUT_MS = 10_000;
/** Ceiling matching the orchestrator's default completion budget. */
const COMPLETION_TIMEOUT_MS = 120_000;
const MAX_RESPONSE_TEXT_BYTES = 4 * 1024;

export const MAX_USER_MESSAGE_LENGTH = 8000;
const MAX_CONVERSATION_ID_LENGTH = 256;
const MAX_TITLE_LENGTH = MAX_CONVERSATION_TITLE_LENGTH;
export const CONVERSATION_PAGE_SIZE = 20;
export const MESSAGE_PAGE_SIZE = 50;
const MAX_HISTORY_PAGE_SIZE = 100;

export interface PublicConversation {
  readonly id: string;
  readonly title: string | null;
  readonly status: string;
  readonly messageCount: number;
  readonly createdAt: string;
  readonly updatedAt: string;
  /** Authoritative pin state; absent in pre-1.2 responses, so never assumed. */
  readonly pinned: boolean;
}

export interface ValidCompletionInput {
  readonly conversationId: string;
  readonly model: string;
  readonly message: string;
}

interface GatewayAuth {
  readonly baseUrl: URL;
  readonly token: string;
}

export interface ChatDeps {
  readonly fetchFn?: typeof fetch;
  readonly accessToken?: string;
  readonly readTokenFile?: () => Promise<string>;
  readonly gatewayUrl?: string;
  readonly env?: NodeJS.ProcessEnv;
}

function envValue(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const raw = env[name];
  return typeof raw === "string" ? raw : undefined;
}

async function resolveGatewayAuth(deps: ChatDeps): Promise<GatewayAuth> {
  const env = deps.env ?? process.env;
  const baseUrl = resolveGatewayBaseUrl(
    deps.gatewayUrl ?? envValue(env, "OICUNT_PLATFORM_GATEWAY_URL"),
  );
  return { baseUrl, token: await readGatewayCredential(deps, env) };
}

function isTimeout(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === "TimeoutError" || error.name === "AbortError")
  );
}

async function readSafeErrorText(response: Response): Promise<string> {
  try {
    const text = await response.text();
    return text.slice(0, MAX_RESPONSE_TEXT_BYTES);
  } catch {
    return "";
  }
}

// Keep only public contract codes. A malformed upstream response can put
// arbitrary internal text in the code field as well as the message field.
const PUBLIC_GATEWAY_ERROR_CODES = new Set([
  "VALIDATION_ERROR", "AUTHENTICATION_ERROR", "FORBIDDEN", "RATE_LIMITED",
  "DAILY_LIMITED", "CONCURRENCY_LIMITED", "MODEL_UNAVAILABLE", "PROVIDER_UNAVAILABLE",
  "TIMEOUT", "CANCELLED", "PERSISTENCE_FAILURE", "INTERNAL_ERROR",
]);

/** Extract a public error code from a Gateway JSON error envelope, if any. */
function gatewayErrorCode(text: string): string | null {
  try {
    const body: unknown = JSON.parse(text);
    if (body !== null && typeof body === "object" && !Array.isArray(body)) {
      const error = (body as Record<string, unknown>)["error"];
      if (error !== null && typeof error === "object" && !Array.isArray(error)) {
        const code = (error as Record<string, unknown>)["code"];
        if (typeof code === "string" && PUBLIC_GATEWAY_ERROR_CODES.has(code)) {
          return code;
        }
      }
    }
  } catch {
    // Not JSON — no code to extract.
  }
  return null;
}

function mapStatus(
  status: number,
  errorText: string,
  action: string,
  identity = false,
): GatewayModelsError {
  if (status === 401) {
    return new GatewayModelsError(
      503,
      "TOKEN_REJECTED",
      identity ? "Gateway rejected the account credential" : "Development credentials were rejected",
    );
  }
  if (status === 403) {
    return new GatewayModelsError(
      403,
      "FORBIDDEN",
      `${action} was denied`,
    );
  }
  if (status === 400 || status === 404 || status === 409) {
    const code = gatewayErrorCode(errorText) ?? "VALIDATION_ERROR";
    return new GatewayModelsError(status, code, `${action} was rejected`);
  }
  if (status === 429) {
    const code = gatewayErrorCode(errorText);
    return new GatewayModelsError(
      429,
      code === "DAILY_LIMITED" ? "DAILY_LIMITED" : code === "CONCURRENCY_LIMITED" ? "CONCURRENCY_LIMITED" : "RATE_LIMITED",
      code === "DAILY_LIMITED" ? "You've reached your daily message limit. Please try again after your limit resets."
        : `${action} was temporarily rate limited`,
    );
  }
  return new GatewayModelsError(502, "GATEWAY_ERROR", `${action} failed`);
}

function toPublicConversation(data: unknown): PublicConversation {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new GatewayModelsError(
      502,
      "BAD_RESPONSE",
      "Conversation response was unreadable",
    );
  }
  const record = data as Record<string, unknown>;
  // The ID is always server-generated upstream; it is validated here and
  // never invented.
  if (typeof record["id"] !== "string" || record["id"] === "") {
    throw new GatewayModelsError(
      502,
      "BAD_RESPONSE",
      "Conversation response was unreadable",
    );
  }
  return {
    id: record["id"],
    title: typeof record["title"] === "string" ? record["title"] : null,
    status: typeof record["status"] === "string" ? record["status"] : "active",
    messageCount:
      typeof record["messageCount"] === "number" ? record["messageCount"] : 0,
    createdAt: typeof record["createdAt"] === "string" ? record["createdAt"] : "",
    updatedAt: typeof record["updatedAt"] === "string" ? record["updatedAt"] : "",
    pinned: record["pinned"] === true,
  };
}

/**
 * Create a conversation upstream. The returned ID is the only ID BILLY
 * ever uses — one conversation per chat, never per message.
 */
export async function createConversation(
  deps: ChatDeps & { readonly title?: unknown },
): Promise<PublicConversation> {
  const { title, ...authDeps } = deps;
  if (
    title !== undefined &&
    (typeof title !== "string" || title.trim() === "" || title.length > MAX_TITLE_LENGTH)
  ) {
    throw new GatewayModelsError(
      400,
      "INVALID_REQUEST",
      "Conversation title is invalid",
    );
  }
  const { baseUrl, token } = await resolveGatewayAuth(authDeps);
  const url = new URL(GATEWAY_CONVERSATIONS_PATH, baseUrl);
  const fetchFn = deps.fetchFn ?? fetch;
  let response: Response;
  try {
    response = await fetchFn(url.toString(), {
      method: "POST",
      redirect: "error",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(title === undefined ? {} : { title }),
      signal: AbortSignal.timeout(CONVERSATION_TIMEOUT_MS),
    });
  } catch (error) {
    if (isTimeout(error)) {
      throw new GatewayModelsError(
        504,
        "GATEWAY_TIMEOUT",
        "Conversation creation timed out",
      );
    }
    throw new GatewayModelsError(
      502,
      "GATEWAY_UNREACHABLE",
      "Conversation creation failed",
    );
  }
  if (!response.ok) {
    throw mapStatus(
      response.status,
      await readSafeErrorText(response),
      "Conversation creation", Boolean(deps.accessToken),
    );
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new GatewayModelsError(
      502,
      "BAD_RESPONSE",
      "Conversation response was unreadable",
    );
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new GatewayModelsError(
      502,
      "BAD_RESPONSE",
      "Conversation response was unreadable",
    );
  }
  return toPublicConversation((body as Record<string, unknown>)["data"]);
}

/**
 * Validate a BFF completion request before any upstream call. Pure and
 * unit-testable: invalid input throws 400 without touching the network.
 */
export function validateCompletionInput(body: unknown): ValidCompletionInput {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new GatewayModelsError(
      400,
      "INVALID_REQUEST",
      "Completion request is invalid",
    );
  }
  const record = body as Record<string, unknown>;
  const conversationId = record["conversationId"];
  const model = record["model"];
  const message = record["message"];
  if (
    typeof conversationId !== "string" ||
    conversationId === "" ||
    conversationId.length > MAX_CONVERSATION_ID_LENGTH
  ) {
    throw new GatewayModelsError(
      400,
      "INVALID_REQUEST",
      "Completion request is invalid",
    );
  }
  if (typeof model !== "string" || !OICUNT_MODEL_ID_PATTERN.test(model)) {
    throw new GatewayModelsError(
      400,
      "INVALID_REQUEST",
      "Completion request is invalid",
    );
  }
  if (
    typeof message !== "string" ||
    message.trim() === "" ||
    message.length > MAX_USER_MESSAGE_LENGTH
  ) {
    throw new GatewayModelsError(
      400,
      "INVALID_REQUEST",
      "Completion request is invalid",
    );
  }
  return { conversationId, model, message };
}

export interface OpenStreamDeps extends ChatDeps {
  readonly input: ValidCompletionInput;
  /** Client abort propagates upstream; the ceiling bounds hung streams. */
  readonly clientSignal?: AbortSignal;
}

export interface DailyUsage {
  readonly limit: number;
  readonly used: number;
  readonly remaining: number;
  readonly resetAt: string;
}

export async function fetchDailyUsage(deps: ChatDeps): Promise<DailyUsage> {
  const { baseUrl, token } = await resolveGatewayAuth(deps);
  let response: Response;
  try {
    response = await (deps.fetchFn ?? fetch)(new URL('/api/v1/ai/usage', baseUrl), {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      cache: 'no-store', signal: AbortSignal.timeout(5000), redirect: 'error',
    });
  } catch {
    throw new GatewayModelsError(503, 'GATEWAY_UNREACHABLE', 'Usage status is unavailable');
  }
  if (!response.ok) throw mapStatus(response.status, await readSafeErrorText(response), 'Usage status', Boolean(deps.accessToken));
  let body: unknown;
  try { body = await response.json(); } catch { throw new GatewayModelsError(502, 'BAD_RESPONSE', 'Usage status is unreadable'); }
  const data = body && typeof body === 'object' ? (body as Record<string, unknown>).data : null;
  if (!data || typeof data !== 'object' || Array.isArray(data))
    throw new GatewayModelsError(502, 'BAD_RESPONSE', 'Usage status is unreadable');
  const value = data as Record<string, unknown>;
  if (!Number.isSafeInteger(value.limit) || !Number.isSafeInteger(value.used) ||
      !Number.isSafeInteger(value.remaining) || typeof value.resetAt !== 'string' ||
      !Number.isFinite(Date.parse(value.resetAt)) ||
      (value.limit as number) < 1 || (value.used as number) < 0 ||
      value.remaining !== Math.max(0, (value.limit as number) - (value.used as number)))
    throw new GatewayModelsError(502, 'BAD_RESPONSE', 'Usage status is unreadable');
  return value as unknown as DailyUsage;
}

/**
 * Open a single upstream SSE completion. Exactly one fetch per call —
 * callers must not retry: the turn may already be persisted.
 */
export async function openCompletionStream(
  deps: OpenStreamDeps,
): Promise<Response> {
  const { input, clientSignal, ...authDeps } = deps;
  const { baseUrl, token } = await resolveGatewayAuth(authDeps);
  const url = new URL(GATEWAY_COMPLETIONS_PATH, baseUrl);
  const fetchFn = deps.fetchFn ?? fetch;
  const signals = clientSignal
    ? [clientSignal, AbortSignal.timeout(COMPLETION_TIMEOUT_MS)]
    : [AbortSignal.timeout(COMPLETION_TIMEOUT_MS)];
  let response: Response;
  try {
    response = await fetchFn(url.toString(), {
      method: "POST",
      redirect: "error",
      headers: {
        Accept: "text/event-stream",
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        conversationId: input.conversationId,
        model: input.model,
        // Only the new user message — the server hydrates history itself.
        messages: [{ role: "user", content: input.message }],
        stream: true,
        exposeReasoning: false,
      }),
      signal: AbortSignal.any(signals),
    });
  } catch (error) {
    if (clientSignal?.aborted) {
      throw new GatewayModelsError(499, "CLIENT_ABORTED", "Completion was cancelled");
    }
    if (isTimeout(error)) {
      throw new GatewayModelsError(
        504,
        "GATEWAY_TIMEOUT",
        "Completion request timed out",
      );
    }
    throw new GatewayModelsError(
      502,
      "GATEWAY_UNREACHABLE",
      "Completion request failed",
    );
  }
  if (!response.ok) {
    throw mapStatus(
      response.status,
      await readSafeErrorText(response),
      "Completion request",
      Boolean(deps.accessToken),
    );
  }
  if (!response.body) {
    throw new GatewayModelsError(
      502,
      "BAD_RESPONSE",
      "Completion response was unreadable",
    );
  }
  return response;
}

/**
 * Validate a conversation identifier supplied by the browser. IDs are
 * server-generated (`conv_<32hex>`) but the check stays structural —
 * non-empty string within bounds — so future formats keep working.
 */
export function validateConversationId(value: unknown): string {
  if (
    typeof value !== "string" ||
    value === "" ||
    value.length > MAX_CONVERSATION_ID_LENGTH
  ) {
    throw new GatewayModelsError(
      400,
      "INVALID_REQUEST",
      "Conversation identifier is invalid",
    );
  }
  return value;
}

export interface ConversationList {
  readonly conversations: readonly PublicConversation[];
  readonly total: number;
  readonly hasMore: boolean;
  readonly page: { readonly limit: number; readonly nextCursor: string | null };
}

export interface ConversationPageOptions {
  readonly limit?: number | undefined;
  readonly cursor?: string | undefined;
  readonly signal?: AbortSignal | undefined;
}

export interface MessagePageOptions {
  readonly limit?: number | undefined;
  readonly beforeSequence?: number | undefined;
  readonly signal?: AbortSignal | undefined;
}

function paginationError(message: string) {
  return new GatewayModelsError(400, "INVALID_REQUEST", message);
}

function singleQueryValue(params: URLSearchParams, name: string): string | undefined {
  const values = params.getAll(name);
  if (values.length > 1) throw paginationError(`Query parameter '${name}' must appear once`);
  return values[0];
}

function parsePageLimit(value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  if (!/^[1-9]\d*$/.test(value)) throw paginationError("Page limit must be a positive integer");
  const limit = Number(value);
  if (!Number.isSafeInteger(limit) || limit > MAX_HISTORY_PAGE_SIZE) {
    throw paginationError(`Page limit must be between 1 and ${MAX_HISTORY_PAGE_SIZE}`);
  }
  return limit;
}

function validateConversationCursor(value: string): string {
  if (!/^[A-Za-z0-9_-]{1,342}$/.test(value)) throw paginationError("Conversation cursor is invalid");
  try {
    const bytes = Buffer.from(value, "base64url");
    if (bytes.length > 256 || bytes.toString("base64url") !== value) throw new Error();
    const payload: unknown = JSON.parse(bytes.toString("utf8"));
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error();
    const record = payload as Record<string, unknown>;
    const stamp = record["updatedAt"];
    if (
      Object.keys(record).sort().join(",") !== "id,kind,updatedAt,v" ||
      record["v"] !== 1 || record["kind"] !== "conversations" ||
      typeof record["id"] !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(record["id"]) ||
      typeof stamp !== "string" ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(stamp) ||
      !Number.isFinite(Date.parse(stamp)) ||
      new Date(Date.parse(stamp)).toISOString().slice(0, 19) !== stamp.slice(0, 19)
    ) throw new Error();
  } catch {
    throw paginationError("Conversation cursor is invalid");
  }
  return value;
}

export function parseConversationPageQuery(params: URLSearchParams): {
  readonly limit: number;
  readonly cursor?: string | undefined;
} {
  for (const key of params.keys()) {
    if (key !== "limit" && key !== "cursor") throw paginationError(`Unsupported query parameter '${key}'`);
  }
  const limit = parsePageLimit(singleQueryValue(params, "limit"), CONVERSATION_PAGE_SIZE);
  const cursor = singleQueryValue(params, "cursor");
  return { limit, ...(cursor === undefined ? {} : { cursor: validateConversationCursor(cursor) }) };
}

export function parseMessagePageQuery(params: URLSearchParams): {
  readonly limit: number;
  readonly beforeSequence?: number | undefined;
} {
  for (const key of params.keys()) {
    if (key !== "latest" && key !== "limit" && key !== "beforeSequence") {
      throw paginationError(`Unsupported query parameter '${key}'`);
    }
  }
  const latest = singleQueryValue(params, "latest");
  const rawLimit = singleQueryValue(params, "limit");
  const rawBefore = singleQueryValue(params, "beforeSequence");
  if (latest !== "true") throw paginationError("'latest=true' is required for message history");
  const limit = parsePageLimit(rawLimit, MESSAGE_PAGE_SIZE);
  let beforeSequence: number | undefined;
  if (rawBefore !== undefined) {
    if (!/^[1-9]\d*$/.test(rawBefore)) throw paginationError("beforeSequence is invalid");
    beforeSequence = Number(rawBefore);
    if (!Number.isSafeInteger(beforeSequence) || beforeSequence > 2_147_483_647) {
      throw paginationError("beforeSequence is invalid");
    }
  }
  return { limit, ...(beforeSequence === undefined ? {} : { beforeSequence }) };
}

interface GatewayRequest {
  readonly method: "GET" | "PATCH" | "DELETE";
  readonly path: string;
  readonly action: string;
  readonly body?: unknown;
  readonly signal?: AbortSignal | undefined;
}

async function gatewayRequest(
  deps: ChatDeps,
  request: GatewayRequest,
): Promise<unknown> {
  const { baseUrl, token } = await resolveGatewayAuth(deps);
  const url = new URL(request.path, baseUrl);
  const fetchFn = deps.fetchFn ?? fetch;
  const hasBody = request.body !== undefined;
  let response: Response;
  try {
    response = await fetchFn(url.toString(), {
      method: request.method,
      redirect: "error",
      headers: {
        Accept: "application/json",
        ...(hasBody ? { "Content-Type": "application/json" } : {}),
        Authorization: `Bearer ${token}`,
      },
      ...(hasBody ? { body: JSON.stringify(request.body) } : {}),
      signal: request.signal
        ? AbortSignal.any([request.signal, AbortSignal.timeout(CONVERSATION_TIMEOUT_MS)])
        : AbortSignal.timeout(CONVERSATION_TIMEOUT_MS),
    });
  } catch (error) {
    if (isTimeout(error)) {
      throw new GatewayModelsError(504, "GATEWAY_TIMEOUT", `${request.action} timed out`);
    }
    throw new GatewayModelsError(502, "GATEWAY_UNREACHABLE", `${request.action} failed`);
  }
  if (!response.ok) {
    throw mapStatus(response.status, await readSafeErrorText(response), request.action, Boolean(deps.accessToken));
  }
  try {
    return await response.json();
  } catch {
    throw new GatewayModelsError(502, "BAD_RESPONSE", `${request.action} was unreadable`);
  }
}

/**
 * Fetch one opted-in conversation page in Gateway order.
 */
export async function listConversations(
  deps: ChatDeps = {},
  options: ConversationPageOptions = {},
): Promise<ConversationList> {
  const limit = options.limit ?? CONVERSATION_PAGE_SIZE;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_HISTORY_PAGE_SIZE) {
    throw paginationError(`Page limit must be between 1 and ${MAX_HISTORY_PAGE_SIZE}`);
  }
  const cursor = options.cursor === undefined ? undefined : validateConversationCursor(options.cursor);
  const query = new URLSearchParams({ limit: String(limit) });
  if (cursor !== undefined) query.set("cursor", cursor);
  const body = await gatewayRequest(deps, {
    method: "GET",
    path: `${GATEWAY_CONVERSATIONS_PATH}?${query.toString()}`,
    action: "Conversation listing",
    signal: options.signal,
  });
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new GatewayModelsError(502, "BAD_RESPONSE", "Conversation listing was unreadable");
  }
  const data = (body as Record<string, unknown>)["data"];
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new GatewayModelsError(502, "BAD_RESPONSE", "Conversation listing was unreadable");
  }
  const record = data as Record<string, unknown>;
  if (!Array.isArray(record["conversations"]) || typeof record["hasMore"] !== "boolean") {
    throw new GatewayModelsError(502, "BAD_RESPONSE", "Conversation listing was unreadable");
  }
  const page = record["page"];
  if (!page || typeof page !== "object" || Array.isArray(page)) {
    throw new GatewayModelsError(502, "BAD_RESPONSE", "The Gateway did not return conversation pagination metadata.");
  }
  const pageRecord = page as Record<string, unknown>;
  const hasMore = record["hasMore"];
  const nextCursor = pageRecord["nextCursor"];
  let checkedCursor: string | null = null;
  try {
    if (hasMore && typeof nextCursor === "string") checkedCursor = validateConversationCursor(nextCursor);
  } catch {
    // Upstream contract violations are reported as a bad Gateway response.
  }
  if (
    pageRecord["limit"] !== limit || record["conversations"].length > limit ||
    (hasMore && record["conversations"].length === 0) ||
    (hasMore
      ? checkedCursor === null || checkedCursor === cursor
      : nextCursor !== null)
  ) {
    throw new GatewayModelsError(502, "BAD_RESPONSE", "Conversation page metadata was invalid");
  }
  const total = record["total"];
  if (typeof total !== "number" || !Number.isSafeInteger(total) || total < 0) {
    throw new GatewayModelsError(502, "BAD_RESPONSE", "Conversation total was invalid");
  }
  return {
    conversations: record["conversations"].map((entry) => toPublicConversation(entry)),
    total,
    hasMore,
    page: { limit, nextCursor: checkedCursor },
  };
}

export interface HistoryMessage {
  readonly id: string;
  readonly conversationId: string;
  readonly turnId: string;
  readonly sequenceNumber: number;
  readonly role: "user" | "assistant";
  readonly content: string;
  readonly createdAt: string;
  readonly model?: string | undefined;
  readonly completionId?: string | undefined;
  readonly finishReason?: "stop" | "length" | "tool_calls" | "content_filter" | "error" | "cancelled" | undefined;
  readonly usage?: ConfirmedTokenUsage | undefined;
}

export interface MessageHistory {
  readonly messages: readonly HistoryMessage[];
  readonly hasMore: boolean;
  readonly page: { readonly limit: number; readonly nextBeforeSequence: number | null };
}

function toHistoryMessage(entry: unknown): HistoryMessage | null {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
    return null;
  }
  const record = entry as Record<string, unknown>;
  if (typeof record["id"] !== "string" || record["id"] === "") {
    return null;
  }
  if (typeof record["conversationId"] !== "string" || record["conversationId"] === "") return null;
  if (typeof record["turnId"] !== "string" || record["turnId"] === "") {
    return null;
  }
  if (
    typeof record["sequenceNumber"] !== "number" ||
    !Number.isSafeInteger(record["sequenceNumber"]) || record["sequenceNumber"] < 1
  ) {
    return null;
  }
  if (typeof record["createdAt"] !== "string") {
    return null;
  }
  if (typeof record["role"] !== "string" || !["user", "assistant", "system", "tool"].includes(record["role"])) return null;
  const content = messageContentToText(record["content"]);
  const metadata = record["metadata"] && typeof record["metadata"] === "object" && !Array.isArray(record["metadata"])
    ? record["metadata"] as Record<string, unknown>
    : {};
  const usage = record["role"] === "assistant" ? confirmedTokenUsage(metadata["usage"]) : null;
  return {
    id: record["id"],
    conversationId: record["conversationId"],
    turnId: record["turnId"],
    sequenceNumber: record["sequenceNumber"],
    role: toDisplayRole(record["role"]),
    content,
    createdAt: record["createdAt"],
    ...(typeof metadata["model"] === "string" && OICUNT_MODEL_ID_PATTERN.test(metadata["model"])
      ? { model: metadata["model"] }
      : {}),
    ...(typeof metadata["completionId"] === "string" && /^[A-Za-z0-9._:-]{1,128}$/.test(metadata["completionId"])
      ? { completionId: metadata["completionId"] }
      : {}),
    ...(["stop", "length", "tool_calls", "content_filter", "error", "cancelled"].includes(String(metadata["finishReason"]))
      ? { finishReason: metadata["finishReason"] as HistoryMessage["finishReason"] }
      : {}),
    ...(usage ? { usage } : {}),
  };
}

/**
 * Fetch the latest or an earlier page, in ascending sequence order.
 */
export async function listMessages(
  deps: ChatDeps & { readonly conversationId: unknown },
  options: MessagePageOptions = {},
): Promise<MessageHistory> {
  const { conversationId, ...authDeps } = deps;
  const id = validateConversationId(conversationId);
  const limit = options.limit ?? MESSAGE_PAGE_SIZE;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_HISTORY_PAGE_SIZE) {
    throw paginationError(`Page limit must be between 1 and ${MAX_HISTORY_PAGE_SIZE}`);
  }
  const beforeSequence = options.beforeSequence;
  if (beforeSequence !== undefined &&
      (!Number.isSafeInteger(beforeSequence) || beforeSequence < 1 || beforeSequence > 2_147_483_647)) {
    throw paginationError("beforeSequence is invalid");
  }
  const query = new URLSearchParams({ latest: "true", limit: String(limit) });
  if (beforeSequence !== undefined) query.set("beforeSequence", String(beforeSequence));
  const body = await gatewayRequest(authDeps, {
    method: "GET",
    path: `${GATEWAY_CONVERSATIONS_PATH}/${encodeURIComponent(id)}/messages?${query.toString()}`,
    action: "Message listing",
    signal: options.signal,
  });
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new GatewayModelsError(502, "BAD_RESPONSE", "Message listing was unreadable");
  }
  const data = (body as Record<string, unknown>)["data"];
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new GatewayModelsError(502, "BAD_RESPONSE", "Message listing was unreadable");
  }
  const record = data as Record<string, unknown>;
  if (!Array.isArray(record["messages"]) || typeof record["hasMore"] !== "boolean") {
    throw new GatewayModelsError(502, "BAD_RESPONSE", "Message listing was unreadable");
  }
  const messages: HistoryMessage[] = [];
  const ids = new Set<string>();
  for (const entry of record["messages"]) {
    const message = toHistoryMessage(entry);
    if (message === null || message.conversationId !== id || ids.has(message.id) ||
      (beforeSequence !== undefined && message.sequenceNumber >= beforeSequence) ||
      (messages.length > 0 && message.sequenceNumber <= messages[messages.length - 1]!.sequenceNumber)) {
      throw new GatewayModelsError(502, "BAD_RESPONSE", "Message history page contained invalid records");
    }
    ids.add(message.id);
    messages.push(message);
  }
  const page = record["page"];
  if (!page || typeof page !== "object" || Array.isArray(page)) {
    throw new GatewayModelsError(502, "BAD_RESPONSE", "The Gateway did not return latest-message pagination metadata.");
  }
  const pageRecord = page as Record<string, unknown>;
  const rawNext = pageRecord["nextBeforeSequence"];
  const hasMore = record["hasMore"] === true;
  const validNext = rawNext === null ||
    (typeof rawNext === "number" && Number.isSafeInteger(rawNext) && rawNext > 0 && rawNext <= 2_147_483_647);
  if (pageRecord["limit"] !== limit || messages.length > limit || !validNext ||
    (hasMore && messages.length > 0 ? rawNext !== messages[0]!.sequenceNumber : rawNext !== null)) {
    throw new GatewayModelsError(502, "BAD_RESPONSE", "Message page metadata was invalid");
  }
  return {
    messages,
    hasMore: hasMore && messages.length > 0,
    page: { limit, nextBeforeSequence: rawNext as number | null },
  };
}

/** Title accepted by the public conversation contract, trimmed. */
export function validateConversationTitle(value: unknown): string {
  if (
    typeof value !== "string" ||
    value.trim() === "" ||
    value.trim().length > MAX_TITLE_LENGTH
  ) {
    throw new GatewayModelsError(
      400,
      "INVALID_REQUEST",
      "Conversation title is invalid",
    );
  }
  return value.trim();
}

export interface UpdateConversationInput {
  readonly title?: string | undefined;
  readonly pinned?: boolean | undefined;
}

/**
 * Rename and/or pin a conversation. Pin state is stored with the
 * conversation upstream, so it survives reloads, sign-outs and other
 * devices — never browser storage.
 */
export async function updateConversation(
  deps: ChatDeps & {
    readonly conversationId: unknown;
    readonly title?: unknown;
    readonly pinned?: unknown;
  },
): Promise<PublicConversation> {
  const { conversationId, title, pinned, ...authDeps } = deps;
  const id = validateConversationId(conversationId);
  if (title === undefined && pinned === undefined) {
    throw new GatewayModelsError(400, "INVALID_REQUEST", "Conversation update is empty");
  }
  if (pinned !== undefined && typeof pinned !== "boolean") {
    throw new GatewayModelsError(400, "INVALID_REQUEST", "Conversation pin state is invalid");
  }
  const body: UpdateConversationInput = {
    ...(title === undefined ? {} : { title: validateConversationTitle(title) }),
    ...(pinned === undefined ? {} : { pinned }),
  };
  const payload = await gatewayRequest(authDeps, {
    method: "PATCH",
    path: `${GATEWAY_CONVERSATIONS_PATH}/${encodeURIComponent(id)}`,
    action: "Conversation update",
    body,
  });
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new GatewayModelsError(502, "BAD_RESPONSE", "Conversation update was unreadable");
  }
  return toPublicConversation((payload as Record<string, unknown>)["data"]);
}

export interface DeletedConversation {
  readonly deleted: true;
  readonly conversationId: string;
}

/**
 * Soft-delete a conversation: Memory keeps the row recoverable but it
 * leaves the user's history. A partial response is never reported as
 * success.
 */
export async function deleteConversation(
  deps: ChatDeps & { readonly conversationId: unknown },
): Promise<DeletedConversation> {
  const { conversationId, ...authDeps } = deps;
  const id = validateConversationId(conversationId);
  const payload = await gatewayRequest(authDeps, {
    method: "DELETE",
    path: `${GATEWAY_CONVERSATIONS_PATH}/${encodeURIComponent(id)}`,
    action: "Conversation deletion",
  });
  const data =
    payload && typeof payload === "object" && !Array.isArray(payload)
      ? (payload as Record<string, unknown>)["data"]
      : undefined;
  const record =
    data && typeof data === "object" && !Array.isArray(data)
      ? (data as Record<string, unknown>)
      : {};
  if (record["deleted"] !== true || record["conversationId"] !== id) {
    throw new GatewayModelsError(
      502,
      "BAD_RESPONSE",
      "Conversation deletion was unreadable",
    );
  }
  return { deleted: true, conversationId: id };
}
