/**
 * Lets a markdown table fit the answer's width instead of scrolling sideways.
 *
 * A table sizes its columns by their content, and the longest unbreakable piece
 * of a column sets the narrowest it can get. For words that is what we want
 * ("Stopped" never splits), but a long id or name with no space in it (a run id,
 * a pipeline or file name) holds its whole column that wide, and a few of them
 * push the table past the chat column or the details panel.
 *
 * So this rehype plugin, on every table cell:
 *
 * - adds a soft break (`<wbr>`) after each `-`, `_`, `/`, `.` and `:` inside a
 *   token longer than 12 characters, so it wraps where a reader expects;
 * - marks the cell `data-long`, which the cell styles in markdown-text.tsx let
 *   break anywhere when even one of those pieces is too wide.
 *
 * A `<wbr>` adds no character, so copied text is unchanged.
 */

type HastNode = {
  type: string;
  tagName?: string;
  value?: string;
  children?: HastNode[];
  properties?: Record<string, unknown>;
};

// Longer than this and a token holds its column too wide to share a row.
const LONG_TOKEN_RE = /\S{13,}/g;
// The point after each separator, unless the token ends there.
const AFTER_SEPARATOR_RE = /(?<=[-_/.:])(?=.)/;
const CELL_TAGS = new Set(["td", "th"]);
// Inline code already breaks anywhere (markdown-styles.css).
const SKIP_TAGS = new Set(["code", "pre"]);

const wbr = (): HastNode => ({
  type: "element",
  tagName: "wbr",
  properties: {},
  children: [],
});

/**
 * `value` with a soft break after each separator inside its long tokens, or
 * `null` when it has no long token.
 */
export function softenLongTokens(value: string): HastNode[] | null {
  const out: HastNode[] = [];
  let text = "";
  let last = 0;
  let found = false;
  for (const match of value.matchAll(LONG_TOKEN_RE)) {
    found = true;
    text += value.slice(last, match.index);
    const pieces = match[0].split(AFTER_SEPARATOR_RE);
    pieces.forEach((piece, i) => {
      text += piece;
      if (i < pieces.length - 1) {
        out.push({ type: "text", value: text }, wbr());
        text = "";
      }
    });
    last = match.index + match[0].length;
  }
  if (!found) return null;
  text += value.slice(last);
  if (text) out.push({ type: "text", value: text });
  return out;
}

/** Soften the text under `node`; true when it held a long token. */
function soften(node: HastNode): boolean {
  if (!node.children) return false;
  let long = false;
  const next: HastNode[] = [];
  for (const child of node.children) {
    if (child.type === "text") {
      const softened = softenLongTokens(child.value ?? "");
      if (softened) {
        long = true;
        next.push(...softened);
        continue;
      }
    } else if (
      child.type === "element" &&
      !SKIP_TAGS.has(child.tagName ?? "") &&
      soften(child)
    ) {
      long = true;
    }
    next.push(child);
  }
  node.children = next;
  return long;
}

function walk(node: HastNode): void {
  for (const child of node.children ?? []) {
    if (child.type !== "element") continue;
    if (CELL_TAGS.has(child.tagName ?? "")) {
      if (soften(child)) {
        child.properties = { ...child.properties, dataLong: true };
      }
    } else {
      walk(child);
    }
  }
}

/** react-markdown rehype plugin; see the module docstring. */
export function rehypeTableCells() {
  return (tree: HastNode) => walk(tree);
}
