import { requireBffSession } from "@/lib/bff-session";
import { invalidRequestBody, readJsonObject } from "@/lib/request-body";
import { NextResponse, type NextRequest } from "next/server";
import {
  GatewayModelsError,
  createConversation,
  listConversations,
  parseConversationPageQuery,
} from "@/lib/gateway-chat";

/**
 * Create a conversation upstream (authenticated session required).
 *
 * Returns the server-generated conversation. BILLY creates one
 * conversation per chat and reuses its ID for every subsequent turn.
 */
export async function POST(req: NextRequest) {
  const auth = await requireBffSession(req);
  if (auth instanceof NextResponse) return auth;
  let body: Record<string, unknown>;
  try {
    body = await readJsonObject(req, 4096, true);
  } catch (error) {
    return invalidRequestBody(error);
  }
  const title = body["title"];
  try {
    const conversation = await createConversation({ ...auth.gateway, title });
    return NextResponse.json(
      { conversation },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    if (error instanceof GatewayModelsError) {
      return NextResponse.json(
        { error: { code: error.code, message: error.message } },
        { status: error.status },
      );
    }
    return NextResponse.json(
      { error: { code: "INTERNAL_ERROR", message: "Conversation creation failed" } },
      { status: 500 },
    );
  }
}

/**
 * List the authenticated user's conversations (development session
 * required). Returns the public projection only; server order preserved.
 */
export async function GET(request: NextRequest) {
  const auth = await requireBffSession(request);
  if (auth instanceof NextResponse) return auth;
  try {
    const options = parseConversationPageQuery(new URL(request.url).searchParams);
    const page = await listConversations(auth.gateway, { ...options, signal: request.signal });
    return NextResponse.json(
      page,
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    if (error instanceof GatewayModelsError) {
      return NextResponse.json(
        { error: { code: error.code, message: error.message } },
        { status: error.status },
      );
    }
    return NextResponse.json(
      { error: { code: "INTERNAL_ERROR", message: "Conversation listing failed" } },
      { status: 500 },
    );
  }
}
