import { NextResponse, type NextRequest } from "next/server";
import { authProfile } from "./auth-profile";
import { authorizeMutation, isDevAuthEnabled, isSessionValid, parseSessionId } from "./dev-auth";
import { identityAuth, SessionFailure } from "./identity-auth";
import { sessionStream } from "./session-stream";

type BoundSession = {
  gateway: { accessToken?: string; gatewayUrl?: string };
  stream?: (signal: AbortSignal) => ReturnType<typeof sessionStream>;
};

function reject(status: number, code: string, message: string) {
  return NextResponse.json({ error: { code, message } }, {
    status, headers: { "Cache-Control": "private, no-store" },
  });
}

export async function requireBffSession(req: NextRequest): Promise<BoundSession | NextResponse> {
  const mutation = req.method !== "GET" && req.method !== "HEAD";
  try {
    if (authProfile() === "development") {
      const cookieHeader = req.headers.get("cookie");
      if (mutation) {
        const auth = authorizeMutation({ headers: req.headers, url: req.url, cookieHeader });
        if (!auth.ok) return reject(auth.status, auth.code, auth.message);
      } else {
        if (!isDevAuthEnabled()) return reject(404, "NOT_FOUND", "Not found");
        if (!isSessionValid(parseSessionId(cookieHeader))) {
          return reject(401, "AUTH_REQUIRED", "Developer sign-in required");
        }
      }
      return { gateway: {} };
    }
    const auth = identityAuth();
    if (mutation && req.headers.get("origin") !== auth.config.origin) {
      return reject(403, "FORBIDDEN", "Same-origin requests only");
    }
    const id = req.cookies.get(auth.sessionCookie)?.value;
    const session = await auth.require(id);
    return {
      gateway: { accessToken: session.access, gatewayUrl: auth.config.gateway },
      stream: (signal) => sessionStream(signal, session.expires, () => auth.require(id)),
    };
  } catch (error) {
    if (error instanceof SessionFailure) return reject(error.status, error.code, error.message);
    return reject(503, "AUTH_UNAVAILABLE", "Account service unavailable");
  }
}
