import { NextRequest, NextResponse } from "next/server";
import { authProfile } from "@/lib/auth-profile";
import { identityAuth, SessionFailure } from "@/lib/identity-auth";

type Context = { params: Promise<{ action: string }> };
const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };

function failure(error: unknown) {
  const known = error instanceof SessionFailure ? error : null;
  return NextResponse.json({ error: { code: known?.code ?? "AUTH_UNAVAILABLE",
    message: known?.message ?? "Account operation could not be confirmed" } },
    { status: known?.status ?? 503, headers });
}
function cookie(response: NextResponse, name: string, value: string, secure: boolean, maxAge: number) {
  response.cookies.set(name, value, { secure, httpOnly: true, sameSite: "lax", path: "/", maxAge });
}

export async function GET(request: NextRequest, context: Context) {
  try {
    if (authProfile() !== "identity") return new Response(null, { status: 404, headers });
    const auth = identityAuth();
    const { config } = auth;
    const { action } = await context.params;
    const browser = request.cookies.get(auth.flowCookie)?.value;
    const sessionId = request.cookies.get(auth.sessionCookie)?.value;
    if (action === "sign-in") {
      if (request.headers.get("sec-fetch-site") === "cross-site") return new Response(null, { status: 403, headers });
      const flow = await auth.start(browser);
      const response = NextResponse.redirect(flow.url, { status: 303, headers });
      cookie(response, auth.flowCookie, flow.browser, config.secure, config.transactionSeconds);
      return response;
    }
    if (action === "callback") {
      if (request.nextUrl.search.length > 4096) return new Response(null, { status: 400, headers });
      const { session, sessionId: rotated } = await auth.complete(request.nextUrl.searchParams, browser, sessionId);
      const response = NextResponse.redirect(config.origin, { status: 303, headers });
      cookie(response, auth.sessionCookie, rotated, config.secure, Math.max(0, Math.floor((session.expires - Date.now()) / 1000)));
      return response;
    }
    if (action === "session") {
      const session = await auth.require(sessionId);
      return NextResponse.json({ authenticated: true, displayName: session.displayName,
        expiresAt: session.expires }, { headers });
    }
    if (action === "signed-out") {
      const params = request.nextUrl.searchParams;
      const state = params.getAll("state");
      if (state.length !== 1 || params.has("error") ||
          !(await auth.confirmLogout(state[0], browser).catch(() => false))) {
        return failure(new SessionFailure(400, "LOGOUT_UNCONFIRMED", "Central sign-out could not be confirmed"));
      }
      return NextResponse.redirect(config.origin, { status: 303, headers });
    }
    return new Response(null, { status: 404, headers });
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: NextRequest, context: Context) {
  try {
    if (authProfile() !== "identity") return new Response(null, { status: 404, headers });
    const auth = identityAuth();
    const { config } = auth;
    if (request.headers.get("origin") !== config.origin) return new Response(null, { status: 403, headers });
    const { action } = await context.params;
    if (action !== "sign-out" && action !== "sign-out-all") return new Response(null, { status: 404, headers });
    const session = await auth.store.read(request.cookies.get(auth.sessionCookie)?.value, true);
    let response: NextResponse = NextResponse.json({ ok: true }, { headers });
    if (action === "sign-out-all") {
      try {
        if (!session) throw new Error("No session");
        const flow = await auth.centralLogout(session, request.cookies.get(auth.flowCookie)?.value);
        response = NextResponse.redirect(flow.url, { status: 303, headers });
        cookie(response, auth.flowCookie, flow.browser, config.secure, config.transactionSeconds);
      } catch {
        response = failure(new SessionFailure(503, "LOGOUT_UNCONFIRMED", "Central sign-out could not be confirmed"));
      }
    }
    cookie(response, auth.sessionCookie, "", config.secure, 0);
    return response;
  } catch (error) {
    return failure(error);
  }
}
