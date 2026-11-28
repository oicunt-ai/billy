export class RequestBodyError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Limit bytes before JSON parsing. Completions allow escaped 8,000-character input. */
export async function readJsonObject(request: Request, maxBytes: number, allowEmpty = false) {
  const invalid = () => new RequestBodyError(400, "Expected a valid JSON object.");
  if (!request.body && allowEmpty) return {};
  if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
    throw new RequestBodyError(415, "Use application/json for this request.");
  }
  const tooLarge = () => new RequestBodyError(413, "Request body is too large.");
  if (Number(request.headers.get("content-length")) > maxBytes) throw tooLarge();
  if (!request.body) throw invalid();

  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const deadline = AbortSignal.any([request.signal, AbortSignal.timeout(5_000)]);
  const cancel = () => { void reader.cancel().catch(() => {}); };
  deadline.addEventListener("abort", cancel, { once: true });
  let text = "";
  let bytes = 0;
  try {
    while (!deadline.aborted) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) throw tooLarge();
      text += decoder.decode(value, { stream: true });
    }
    if (deadline.aborted) throw new RequestBodyError(408, "Request body was interrupted or timed out.");
    text += decoder.decode();
    if (text === "" && allowEmpty) return {};
    const value: unknown = JSON.parse(text);
    if (!value || typeof value !== "object" || Array.isArray(value)) throw invalid();
    return value as Record<string, unknown>;
  } catch (error) {
    cancel();
    if (error instanceof RequestBodyError) throw error;
    if (deadline.aborted) throw new RequestBodyError(408, "Request body was interrupted or timed out.");
    throw invalid();
  } finally {
    deadline.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
}

export function invalidRequestBody(error: unknown) {
  const failure = error instanceof RequestBodyError ? error : new RequestBodyError(400, "Invalid request body.");
  return Response.json({ error: { code: "INVALID_REQUEST", message: failure.message } }, { status: failure.status });
}
