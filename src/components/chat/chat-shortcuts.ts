export const shortcutBindings = [
  { code: "KeyN", key: "N", action: "new-chat", label: "New chat" },
  { code: "KeyK", key: "K", action: "search", label: "Focus conversation search" },
  { code: "KeyB", key: "B", action: "sidebar", label: "Toggle desktop sidebar" },
] as const;

export function shortcutKeys(mac: boolean, key: string) {
  return [mac ? "⌘" : "Ctrl", mac ? "Option" : "Alt", "Shift", key];
}

type ShortcutEvent = Pick<KeyboardEvent, "code" | "ctrlKey" | "metaKey" | "altKey" |
  "shiftKey" | "isComposing" | "repeat" | "defaultPrevented" | "getModifierState">;

export function matchChatShortcut(event: ShortcutEvent, context: {
  mac: boolean;
  editable: boolean;
  overlay: boolean;
  desktop: boolean;
}) {
  if (context.editable || context.overlay || event.isComposing || event.repeat || event.defaultPrevented ||
      event.getModifierState("AltGraph") || !event.altKey || !event.shiftKey ||
      event.metaKey !== context.mac || event.ctrlKey === context.mac) return;
  const action = shortcutBindings.find(({ code }) => code === event.code)?.action;
  if (action === "sidebar" && !context.desktop) return;
  return action;
}

export function isMacPlatform() {
  return typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/i.test(navigator.platform);
}
