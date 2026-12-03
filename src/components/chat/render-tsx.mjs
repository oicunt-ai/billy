/**
 * Minimal TSX loader for `node --test`.
 *
 * Transpiles a component file and its relative imports to CommonJS, then
 * renders static markup with react-dom/server. No DOM is involved, so tests
 * cover markup, ARIA semantics and pure helpers rather than live events.
 */
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const nodeRequire = createRequire(import.meta.url);

const compilerOptions = {
  module: ts.ModuleKind.CommonJS,
  jsx: ts.JsxEmit.ReactJSX,
  esModuleInterop: true,
};

function resolveFileUrl(specifier, parentUrl) {
  const base = new URL(specifier, parentUrl);
  const candidates = [
    base.href,
    `${base.href}.ts`,
    `${base.href}.tsx`,
    `${base.href}/index.ts`,
    `${base.href}/index.tsx`,
  ];
  for (const candidate of candidates) {
    if (existsSync(fileURLToPath(candidate))) return candidate;
  }
  throw new Error(`render-tsx: cannot resolve "${specifier}" from ${parentUrl.href}`);
}

/** Load a TS/TSX module (and its relative imports) as CommonJS. */
export function loadTsxModule(fileUrl) {
  const rootUrl = typeof fileUrl === "string" ? fileUrl : fileUrl.href;
  const cache = new Map();

  function load(moduleUrl) {
    if (cache.has(moduleUrl)) return cache.get(moduleUrl).exports;
    const source = readFileSync(fileURLToPath(moduleUrl), "utf8");
    const code = ts.transpileModule(source, { compilerOptions }).outputText;
    const loaded = { exports: {} };
    cache.set(moduleUrl, loaded);
    const localRequire = (name) => name.startsWith(".")
      ? load(resolveFileUrl(name, new URL(moduleUrl)))
      : nodeRequire(name);
    new Function("require", "module", "exports", code)(localRequire, loaded, loaded.exports);
    return loaded.exports;
  }

  return load(rootUrl);
}

/** Render one exported component to static markup. */
export function renderTsx(fileUrl, exportName, props = {}) {
  const loaded = loadTsxModule(fileUrl);
  const Component = loaded[exportName];
  if (typeof Component !== "function") {
    throw new Error(`render-tsx: "${exportName}" is not a component exported by ${fileUrl}`);
  }
  return renderToStaticMarkup(createElement(Component, props));
}
