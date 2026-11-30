import { requireBffSession } from "@/lib/bff-session";
import { NextResponse, type NextRequest } from "next/server";
import { GatewayModelsError, fetchModelCatalog } from "@/lib/gateway-models";

/**
 * Same-origin model catalog for the BILLY UI.
 *
 * Requires a valid BFF session, obtains the Gateway JWT server-side,
 * and returns only the public projection. The JWT never appears here.
 */
export async function GET(req: NextRequest) {
  const auth = await requireBffSession(req);
  if (auth instanceof NextResponse) return auth;
  try {
    const { models } = await fetchModelCatalog(auth.gateway);
    return NextResponse.json(
      { models },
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
      { error: { code: "INTERNAL_ERROR", message: "Model catalog request failed" } },
      { status: 500 },
    );
  }
}
