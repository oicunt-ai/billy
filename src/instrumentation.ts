export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NEXT_PHASE === "phase-production-build") return;
  const { authProfile } = await import("./lib/auth-profile");
  if (authProfile() === "identity") {
    try {
      const { identityAuth } = await import("./lib/identity-auth");
      await identityAuth().store.ready();
    } catch {
      throw new Error("BILLY Identity configuration or session database is unavailable");
    }
  }
}
