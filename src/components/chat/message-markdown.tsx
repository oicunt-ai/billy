"use client";

import { Check, Copy } from "lucide-react";
import { memo, useState } from "react";
import Markdown, { type Components } from "react-markdown";
import { codeTextOf, copyText, languageOf, markdownImageLink, originalCode } from "./message-markdown-utils";
import { highlightCode } from "./code-highlighting";
import { MAX_MARKDOWN_LENGTH, safeMarkdownOptions } from "./markdown-limits";

function CopyButton({ text, label, iconOnly = false }: { text: string; label: string; iconOnly?: boolean }) {
  const [result, setResult] = useState<"copied" | "failed" | null>(null);
  const Icon = result === "copied" ? Check : Copy;
  const title = "Copy " + label;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <button type="button" aria-label={title} title={title}
        onClick={async () => setResult(await copyText(text, navigator.clipboard))}
        className="billy-nav-button inline-flex min-h-8 items-center gap-1.5 px-2 text-xs text-secondary-text">
        <Icon size={15} strokeWidth={1.75} aria-hidden="true" />
        {iconOnly ? null : "Copy"}
      </button>
      <span role="status" className="text-xs text-secondary-text">
        {result === "copied" ? "Copied" : result === "failed" ? "Copy failed" : ""}
      </span>
    </div>
  );
}

function CodeBlock({ language, raw }: { language: string; raw: string }) {
  const text = originalCode(raw);
  return (
    <div className="billy-code-block">
      <div className="flex min-w-0 items-center justify-between gap-2 border-b border-divider px-3 py-1">
        <span className="truncate font-mono text-xs text-secondary-text">{language || "Plain text"}</span>
        <CopyButton text={text} label="code block" />
      </div>
      <pre tabIndex={0} aria-label={(language || "Plain text") + " code"} className="billy-focus">
        <code>{highlightCode(language, text).map(({ text, kind }, index) =>
          kind ? <span className={"billy-syntax-" + kind} key={index}>{text}</span> : text)}</code>
      </pre>
    </div>
  );
}

const markdownComponents: Components = {
  img({ src, alt }) {
    const label = alt?.trim() || "Image";
    const href = markdownImageLink(src);
    return href ? <a href={href} rel="noreferrer">{label} (image link)</a> : <span>{label}</span>;
  },
  table({ children }) {
    return <div className="billy-table billy-focus" tabIndex={0} role="region" aria-label="Markdown table"><table>{children}</table></div>;
  },
  pre({ children }) {
    const nodes = Array.isArray(children) ? children : [children];
    for (const child of nodes) {
      if (child && typeof child === "object" && "type" in child && child.type === "code" && "props" in child) {
        const props = child.props as { className?: unknown; children?: unknown };
        return <CodeBlock language={languageOf(props.className)} raw={codeTextOf(props.children)} />;
      }
    }
    return <pre>{children}</pre>;
  },
};

export const MessageMarkdown = memo(function MessageMarkdown({ text }: { text: string }) {
  if (text.length > MAX_MARKDOWN_LENGTH) {
    return <div className="markdown-body whitespace-pre-wrap">{text}</div>;
  }
  return (
    <div className="markdown-body">
      <Markdown {...safeMarkdownOptions} components={markdownComponents}>{text}</Markdown>
    </div>
  );
});

export function MessageCopyButton({ text, label = "message" }: { text: string; label?: string }) {
  return <CopyButton text={text} label={label} iconOnly />;
}
