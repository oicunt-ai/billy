import { requireBffSession } from "@/lib/bff-session";
import { invalidRequestBody, readJsonObject } from "@/lib/request-body";
import { NextResponse, type NextRequest } from "next/server";
import {
  GatewayModelsError,
  deleteConversation,
  updateConversation,
} from "@/lib/gateway-chat";

type RouteContext = { params: Promise<{ id: string }> };

function errorResponse(error: unknown): NextResponse {
  if (error instanceof GatewayModelsError) {
    return NextResponse.json(
      { error: { code: error.code, message: error.message } },
      { status: error.status },
    );
  }
  return NextResponse.json(
    { error: { code: "INTERNAL_ERROR", message: "Conversation update failed" } },
    { status: 500 },
  );
}

/**
 * Rename and/or pin one conversation (authenticated session required).
 * Pin state is authoritative upstream, never browser-local.
 */
export async function PATCH(req: NextRequest, { params }: RouteContext) {
  const auth = await requireBffSession(req);
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  let body: Record<string, unknown>;
  try {
    body = await readJsonObject(req, 4096, false);
  } catch (error) {
    return invalidRequestBody(error);
  }
  const record = body;
  try {
    const conversation = await updateConversation({
      ...auth.gateway,
      conversationId: id,
      title: record["title"],
      pinned: record["pinned"],
    });
    return NextResponse.json(
      { conversation },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return errorResponse(error);
  }
}

/**
 * Delete one conversation (authenticated session required). The Gateway
 * soft-deletes it upstream: it leaves the user's history but stays
 * recoverable, and BILLY never claims success before the server confirms.
 */
export async function DELETE(req: NextRequest, { params }: RouteContext) {
  const auth = await requireBffSession(req);
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  try {
    const result = await deleteConversation({ ...auth.gateway, conversationId: id });
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return errorResponse(error);
  }
}
