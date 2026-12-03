/** Provider-confirmed usage only. Unknown measurements are never displayed. */
export interface ConfirmedTokenUsage {
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly totalTokens: number;
  readonly usageSource: "provider";
}

export function confirmedTokenUsage(value: unknown): ConfirmedTokenUsage | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const usage = value as Record<string, unknown>;
  if (usage["usageSource"] !== "provider") return null;
  if (!["promptTokens", "completionTokens", "totalTokens"].every(
    (key) => typeof usage[key] === "number" && Number.isSafeInteger(usage[key]) && (usage[key] as number) >= 0,
  )) return null;
  return {
    promptTokens: usage["promptTokens"] as number,
    completionTokens: usage["completionTokens"] as number,
    totalTokens: usage["totalTokens"] as number,
    usageSource: "provider",
  };
}
