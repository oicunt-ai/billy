import { requireBffSession } from "@/lib/bff-session";
import { invalidRequestBody, readJsonObject } from "@/lib/request-body";
import { NextResponse, type NextRequest } from "next/server";
import {
  GatewayModelsError,
  openCompletionStream,
  validateCompletionInput,
} from "@/lib/gateway-chat";

/**
 * Stream a completion upstream as SSE (authenticated session required).
 *
 * Single attempt only: the request is forwarded once and the upstream
 * byte stream is piped back untouched. Client cancellation propagates via
 * the request signal. Nothing is retried — the turn may already persist.
 */
export async function POST(req: NextRequest) {
  const auth = await requireBffSession(req);
  if (auth instanceof NextResponse) return auth;
  let body: Record<string, unknown>;
  try {
    body = await readJsonObject(req, 65536, false);
  } catch (error) {
    return invalidRequestBody(error);
  }
  let input;
  try {
    input = validateCompletionInput(body);
  } catch (error) {
    if (error instanceof GatewayModelsError) {
      return NextResponse.json(
        { error: { code: error.code, message: error.message } },
        { status: error.status },
      );
    }
    throw error;
  }
  const guard = auth.stream?.(req.signal);
  try {
    const upstream = await openCompletionStream({
      ...auth.gateway,
      input,
      clientSignal: guard?.signal ?? req.signal,
    });
    if (!upstream.body) throw new Error("Missing completion stream");
    return new Response(guard ? guard.wrap(upstream.body) : upstream.body, {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "private, no-store, no-transform",
        "X-Accel-Buffering": "no",
      },
    });
  } catch (error) {
    guard?.stop();
    if (error instanceof GatewayModelsError) {
      if (error.code === "CLIENT_ABORTED") {
        return new Response(null, { status: 499 });
      }
      return NextResponse.json(
        { error: { code: error.code, message: error.message } },
        { status: error.status },
      );
    }
    return NextResponse.json(
      { error: { code: "INTERNAL_ERROR", message: "Completion request failed" } },
      { status: 500 },
    );
  }
}
