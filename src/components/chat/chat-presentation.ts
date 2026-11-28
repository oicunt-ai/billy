export const MAX_MESSAGE_LENGTH = 8_000;

export const promptSuggestions = [
  { label: "Write code", prompt: "Help me write a small program. Ask what it should do, then explain the design and show a working example." },
  { label: "Explore an idea", prompt: "Help me explore an idea. Ask me to describe it, then identify trade-offs and one practical next step." },
  { label: "Learn something", prompt: "Teach me a topic I’m curious about. Ask what I want to learn, then explain it with a simple example." },
] as const;

export function suggestedDraft(current: string, prompt: string) {
  return current === "" ? prompt : current;
}

export function validDraft(draft: string) {
  return draft.length <= MAX_MESSAGE_LENGTH && draft.trim().length > 0;
}

export function isNearBottom(scrollTop: number, clientHeight: number, scrollHeight: number) {
  return scrollHeight - clientHeight - scrollTop <= 96;
}

export function shouldFollowScroll(scrollTop: number, previousBottom: number | null, nextBottom: number) {
  return previousBottom === null || Math.min(previousBottom, nextBottom) - scrollTop <= 96;
}
