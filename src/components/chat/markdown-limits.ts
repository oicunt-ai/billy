import remarkGfm from "remark-gfm";

export const MAX_MARKDOWN_LENGTH = 64_000;
const MAX_DEPTH = 32;
const MAX_NODES = 12_000;

interface MarkdownNode {
  type?: string;
  value?: string;
  children?: MarkdownNode[];
}

/** Before recursive HTML conversion, flatten exceptionally deep or dense trees to plain text. */
export function limitMarkdownTree() {
  return (tree: MarkdownNode, file: { value: unknown }) => {
    const stack = [{ node: tree, depth: 0 }];
    let count = 0;
    while (stack.length > 0) {
      const current = stack.pop()!;
      count++;
      if (count > MAX_NODES || current.depth > MAX_DEPTH) {
        const text = { type: "text", value: String(file.value) };
        const paragraph = { type: "paragraph", children: [text] };
        tree.children = [paragraph];
        return;
      }
      for (const child of current.node.children ?? []) {
        stack.push({ node: child, depth: current.depth + 1 });
      }
    }
  };
}
export const safeMarkdownOptions = { skipHtml: true, remarkPlugins: [limitMarkdownTree, remarkGfm] };
