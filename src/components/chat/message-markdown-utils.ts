/**
 * Pure helpers for Markdown code rendering. No JSX, no runtime imports:
 * safe for `node --test` in addition to browser/server use.
 */

export type CodeChild = unknown;

export function languageOf(className: unknown): string {
  if (typeof className !== "string") {
    return "";
  }
  const match = className.split(" ").find((part) => part.startsWith("language-"));
  return match === undefined ? "" : match.slice("language-".length);
}

export function codeTextOf(children: CodeChild): string {
  if (typeof children === "string") {
    return children;
  }
  if (typeof children === "boolean") {
    return "";
  }
  if (typeof children === "number" || typeof children === "bigint") {
    return String(children);
  }
  if (Array.isArray(children)) {
    return children.map(codeTextOf).join("");
  }
  return "";
}

export function originalCode(markdownCode: string) {
  // Markdown inserts one trailing newline when constructing the code element.
  return markdownCode.replace(/\n$/, "");
}

export function markdownImageLink(src: unknown) {
  if (typeof src !== "string" || !/^https?:\/\//i.test(src)) return undefined;
  try {
    const url = new URL(src);
    if (url.protocol === "https:" || url.protocol === "http:") return url.href;
  } catch {
    // Keep alternative text when the destination is invalid.
  }
  return undefined;
}

export async function copyText(text: string, clipboard: Pick<Clipboard, "writeText"> | undefined) {
  try {
    if (!clipboard) return "failed";
    await clipboard.writeText(text);
    return "copied";
  } catch {
    return "failed";
  }
}
