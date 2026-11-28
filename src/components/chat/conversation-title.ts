import { MAX_CONVERSATION_TITLE_LENGTH } from "./conversation-utils.ts";

const limit = Math.min(64, MAX_CONVERSATION_TITLE_LENGTH);
const fallback = "New conversation";
const graphemes = new Intl.Segmenter("und", { granularity: "grapheme" });
const words = new Intl.Segmenter("und", { granularity: "word" });

export function deriveConversationTitle(prompt: string) {
  const text = prompt
    .replace(/^[ \t]*(?:\x60{3,}|~{3,}).*$/gm, "")
    .replace(/^[ \t]*(?:#{1,6}|>|[-+*]|\d+[.)])[ \t]+/gm, "")
    .replace(/!?\[([^\]\n]+)\]\([^\n)]*\)/g, "$1")
    .replace(/(?<![\p{L}\p{N}])(\*{1,3}|_{1,3}|~~)(\S(?:[^\n]*?\S)?)\1(?![\p{L}\p{N}])/gu, "$2")
    .replace(/\x60+/g, "")
    .replace(/\s+/gu, " ")
    .replace(/\p{Cc}/gu, "")
    .trim();
  if (!/[\p{L}\p{N}\p{S}]/u.test(text)) return fallback;
  if (text.length <= limit) return text;

  let end = 0;
  for (const { index, segment } of graphemes.segment(text)) {
    if (index + segment.length >= limit) break;
    end = index + segment.length;
  }
  let boundary = 0;
  for (const { index, segment, isWordLike } of words.segment(text)) {
    const wordEnd = index + segment.length;
    if (wordEnd > end) break;
    if (isWordLike) boundary = wordEnd;
  }
  const prefix = text.slice(0, boundary >= 48 ? boundary : end).trimEnd();
  return prefix ? prefix + "…" : fallback;
}
