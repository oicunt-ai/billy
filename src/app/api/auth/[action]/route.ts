import { NextRequest, NextResponse } from "next/server";
import { authProfile } from "@/lib/auth-profile";
import { identityAuth, SessionFailure } from "@/lib/identity-auth";
import { accountReference } from "@/lib/account-reference";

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
  let action = "";
  let origin = "";
  try {
    if (authProfile() !== "identity") return new Response(null, { status: 404, headers });
    const auth = identityAuth();
    const { config } = auth;
    origin = config.origin;
    action = (await context.params).action;
    const browser = request.cookies.get(auth.flowCookie)?.value;
    const sessionId = request.cookies.get(auth.sessionCookie)?.value;
    if (action === "sign-in" || action === "sign-up") {
      if (request.headers.get("sec-fetch-site") === "cross-site") return new Response(null, { status: 403, headers });
      const flow = await auth.start(browser, action === "sign-up");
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
        accountReference: accountReference(config.encryptionKey, session.userId, session.tenantId),
        expiresAt: session.expires }, { headers });
    }
    if (action === "signed-out") {
      const params = request.nextUrl.searchParams;
      const state = params.getAll("state");
      if (state.length !== 1 || params.has("error") ||
          !(await auth.confirmLogout(state[0], browser).catch(() => false))) {
        return NextResponse.redirect(new URL("/?accountLogout=unconfirmed", config.origin), { status: 303, headers });
      }
      return NextResponse.redirect(new URL("/?accountLogout=confirmed", config.origin), { status: 303, headers });
    }
    return new Response(null, { status: 404, headers });
  } catch (error) {
    if (origin && (action === "callback" || action === "sign-in" || action === "sign-up")) {
      const known = error instanceof SessionFailure ? error : null;
      const result = known?.status === 403 ? "denied" : known?.status === 503 ? "unavailable" : "failed";
      return NextResponse.redirect(new URL("/?identityAuth=" + result, origin), { status: 303, headers });
    }
    if (origin && action === "signed-out") {
      return NextResponse.redirect(new URL("/?accountLogout=unconfirmed", origin), { status: 303, headers });
    }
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
        response = NextResponse.redirect(new URL("/?accountLogout=unconfirmed", config.origin), { status: 303, headers });
      }
    }
    cookie(response, auth.sessionCookie, "", config.secure, 0);
    return response;
  } catch (error) {
    return failure(error);
  }
}
