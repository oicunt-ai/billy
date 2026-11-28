export const appearances = ["light", "dark", "system"] as const;
export type Appearance = (typeof appearances)[number];
export const appearanceKey = "billy-appearance";

export function parseAppearance(value: unknown): Appearance {
  return value === "light" || value === "dark" ? value : "system";
}

export function persistAppearance(
  preference: Appearance,
  getStorage: () => Pick<Storage, "setItem">,
) {
  try {
    getStorage().setItem(appearanceKey, preference);
  } catch {
    // The document preference still works for the current page.
  }
}
