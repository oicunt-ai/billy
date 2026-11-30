export function authProfile(env = process.env): "development" | "identity" {
  const deployed = env.NODE_ENV === "production" || String(env.NODE_ENV) === "staging" ||
    env.BILLY_DEPLOYMENT_ENV === "staging" || env.BILLY_DEPLOYMENT_ENV === "production" ||
    env.VERCEL_ENV === "preview" || env.VERCEL_ENV === "production";
  const profile = env.BILLY_AUTH_PROFILE ?? (deployed ? undefined : "development");
  if (profile === "identity" || (profile === "development" && !deployed)) return profile;
  throw new Error("Invalid BILLY authentication profile");
}
