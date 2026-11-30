import { requireBffSession } from "@/lib/bff-session";
import { NextResponse, type NextRequest } from "next/server";
import {
  GatewayModelsError,
  listMessages,
  parseMessagePageQuery,
  validateConversationId,
} from "@/lib/gateway-chat";

/**
 * Fetch one bounded page of the authenticated conversation's history.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireBffSession(request);
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  let conversationId: string;
  try {
    conversationId = validateConversationId(id);
  } catch (error) {
    if (error instanceof GatewayModelsError) {
      return NextResponse.json(
        { error: { code: error.code, message: error.message } },
        { status: error.status },
      );
    }
    throw error;
  }
  try {
    const options = parseMessagePageQuery(new URL(request.url).searchParams);
    const page = await listMessages({ ...auth.gateway, conversationId }, { ...options, signal: request.signal });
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
      { error: { code: "INTERNAL_ERROR", message: "Message listing failed" } },
      { status: 500 },
    );
  }
}
