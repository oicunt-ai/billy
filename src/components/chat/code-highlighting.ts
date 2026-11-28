type TokenKind = "comment" | "string" | "number" | "keyword" | "tag";
export interface CodeToken { text: string; kind?: TokenKind }

const aliases = new Map(Object.entries({
  js: "javascript", jsx: "javascript", javascript: "javascript",
  ts: "typescript", tsx: "typescript", typescript: "typescript",
  py: "python", python: "python", sql: "sql", json: "json",
  bash: "bash", sh: "bash", shell: "bash",
  ps1: "powershell", pwsh: "powershell", powershell: "powershell",
  html: "html", xml: "html", css: "css",
}));

const scriptWords = "async await break case catch class const continue default else export extends for from function if import interface let new null return super switch throw true try type undefined var void while false";
const keywords: Record<string, string> = {
  javascript: scriptWords, typescript: scriptWords + " implements readonly keyof infer namespace enum",
  python: "and as async await break class continue def elif else except False finally for from global if import in is lambda None not or pass raise return True try while with yield",
  sql: "SELECT FROM WHERE JOIN LEFT RIGHT INNER OUTER ON INSERT INTO UPDATE SET DELETE CREATE TABLE ALTER DROP GROUP BY ORDER HAVING AS DISTINCT LIMIT OFFSET AND OR NULL UNION VALUES WITH DESC ASC CASE WHEN THEN END",
  json: "true false null",
  bash: "if then else elif fi for in do done while case esac function export echo return exit local",
  powershell: "if elseif else switch foreach for while do until function param return throw try catch finally filter begin process end true false null",
  css: "important inherit initial unset none auto var",
  html: "",
};

export function highlightCode(language: string, source: string): CodeToken[] {
  const canonical = aliases.get(language.toLowerCase());
  if (canonical === undefined || source.length > 20_000) return [{ text: source }];
  const hashComments = canonical === "python" || canonical === "bash" || canonical === "powershell";
  const comments = canonical === "html" ? String.raw`<!--[\s\S]*?(?:-->|$)`
    : hashComments ? String.raw`#[^\r\n]*`
    : canonical === "sql" ? String.raw`--[^\r\n]*|/\*[\s\S]*?(?:\*/|$)`
    : canonical === "json" ? "(?!)"
    : canonical === "css" ? String.raw`/\*[\s\S]*?(?:\*/|$)`
    : String.raw`//[^\r\n]*|/\*[\s\S]*?(?:\*/|$)`;
  const strings = String.raw`"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'`;
  const tags = canonical === "html" ? String.raw`</?[A-Za-z][\w:-]*` : "(?!)";
  const pattern = new RegExp(
    "(?<comment>" + comments + ")|(?<string>" + strings + ")|(?<tag>" + tags +
    ")|(?<number>\\b\\d+(?:\\.\\d+)?\\b)|(?<word>\\b[A-Za-z_][\\w-]*\\b)", "g");
  const caseInsensitive = canonical === "sql" || canonical === "powershell";
  const normalize = (word: string) => caseInsensitive ? word.toLowerCase() : word;
  const words = new Set(keywords[canonical].split(" ").map(normalize));
  const tokens: CodeToken[] = [];
  let cursor = 0;
  for (const match of source.matchAll(pattern)) {
    const parts = match.groups!;
    const kind: TokenKind | undefined =
      parts.comment !== undefined ? "comment" : parts.string !== undefined ? "string"
        : parts.tag !== undefined ? "tag" : parts.number !== undefined ? "number"
        : words.has(normalize(match[0])) ? "keyword" : undefined;
    if (!kind) continue;
    if (match.index > cursor) tokens.push({ text: source.slice(cursor, match.index) });
    tokens.push({ text: match[0], kind });
    cursor = match.index + match[0].length;
  }
  if (cursor < source.length) tokens.push({ text: source.slice(cursor) });
  return tokens.length ? tokens : [{ text: source }];
}
