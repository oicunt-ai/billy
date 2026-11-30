export const IDENTITY_DRAFT_KEY = "billy:identity-draft:v1";
export const IDENTITY_DRAFT_TTL_MS = 10 * 60 * 1000;
const MAX_DRAFT_LENGTH = 8000;

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;
type SavedDraft = { version: 1; account: string; text: string; expires: number };

export function clearIdentityDraft(storage: StorageLike) {
  storage.removeItem(IDENTITY_DRAFT_KEY);
}

export function saveIdentityDraft(storage: StorageLike, account: string | null, text: string, now = Date.now()) {
  if (!account || !text || text.length > MAX_DRAFT_LENGTH) {
    clearIdentityDraft(storage);
    return;
  }
  const value: SavedDraft = { version: 1, account, text, expires: now + IDENTITY_DRAFT_TTL_MS };
  storage.setItem(IDENTITY_DRAFT_KEY, JSON.stringify(value));
}

/** Consume once; mismatched and expired account drafts are always discarded. */
export function takeIdentityDraft(storage: StorageLike, account: string | null, now = Date.now()) {
  const raw = storage.getItem(IDENTITY_DRAFT_KEY);
  clearIdentityDraft(storage);
  if (!account || !raw) return "";
  try {
    const value = JSON.parse(raw) as Partial<SavedDraft>;
    return value.version === 1 && value.account === account && typeof value.text === "string" &&
      value.text.length <= MAX_DRAFT_LENGTH && typeof value.expires === "number" &&
      value.expires > now && value.expires <= now + IDENTITY_DRAFT_TTL_MS ? value.text : "";
  } catch {
    return "";
  }
}
