"use client";

import "./markdown-styles.css";

import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeKatex from "rehype-katex";
import remarkMath from "remark-math";
import {
  Children,
  FC,
  isValidElement,
  memo,
  useState,
  useEffect,
  useMemo,
  ReactElement,
  ReactNode,
} from "react";
import { CheckIcon, CopyIcon } from "lucide-react";
import { SyntaxHighlighter } from "@/components/thread/syntax-highlighter";
import {
  DataTable,
  type DataTableCell,
  type DataTableColumn,
} from "@/components/thread/data-table";

import { TooltipIconButton } from "@/components/thread/tooltip-icon-button";
import { cn } from "@/lib/utils";
import {
  rehypeLocalizeTimestamps,
  formatLocalTimestamp,
} from "@/lib/localize-timestamps";
import { rehypeTableCells } from "@/lib/table-cells";

import "katex/dist/katex.min.css";

interface CodeHeaderProps {
  language?: string;
  code: string;
}

const useCopyToClipboard = ({
  copiedDuration = 3000,
}: {
  copiedDuration?: number;
} = {}) => {
  const [isCopied, setIsCopied] = useState<boolean>(false);

  const copyToClipboard = (value: string) => {
    if (!value) return;

    navigator.clipboard.writeText(value).then(() => {
      setIsCopied(true);
      setTimeout(() => setIsCopied(false), copiedDuration);
    });
  };

  return { isCopied, copyToClipboard };
};

const CodeHeader: FC<CodeHeaderProps> = ({ language, code }) => {
  const { isCopied, copyToClipboard } = useCopyToClipboard();
  const onCopy = () => {
    if (!code || isCopied) return;
    copyToClipboard(code);
  };

  return (
    <div className="bg-ink-raised text-background flex h-8 items-center justify-between gap-4 pr-1 pl-4">
      <span className="font-mono text-xs lowercase">{language}</span>
      <TooltipIconButton
        tooltip="Copy"
        onClick={onCopy}
      >
        {!isCopied && <CopyIcon />}
        {isCopied && <CheckIcon />}
      </TooltipIconButton>
    </div>
  );
};

/**
 * Renders a UTC timestamp (wrapped by the `rehypeLocalizeTimestamps` plugin)
 * in the viewer's local timezone. The original UTC text is shown on first
 * paint / SSR to stay hydration-safe, then swapped to local time after mount
 * so it always matches the browser's zone. Hovering shows the source UTC value.
 */
const LocalTime: FC<{ dateTime?: string; children?: ReactNode }> = ({
  dateTime,
  children,
}) => {
  const original = String(children ?? "");
  const [local, setLocal] = useState<string | null>(null);

  useEffect(() => {
    if (!dateTime) return;
    const parsed = new Date(dateTime);
    if (!Number.isNaN(parsed.getTime())) setLocal(formatLocalTimestamp(parsed));
  }, [dateTime]);

  return (
    <time
      dateTime={dateTime}
      title={local ? `Source: ${original}` : undefined}
      className="decoration-muted-foreground underline decoration-dotted decoration-1 underline-offset-4"
    >
      {local ?? original}
    </time>
  );
};

// A citation marker is the literal "[n]" that linkifyCitations turns into a link.
const CITATION_RE = /^\[(\d+)\]$/;

// A link in reading text: black, with a citation-red underline that thickens on
// hover. Shared with the turn overview's links.
export const LINK_CLASS =
  "text-foreground decoration-cite/60 hover:decoration-cite focus-visible:ring-ring rounded-[2px] font-normal underline decoration-1 underline-offset-4 transition-colors outline-none hover:decoration-2 focus-visible:ring-2";

function textOf(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  return "";
}

// A table fits the answer's width and never scrolls sideways. Cells wrap
// between words, and a long id or name (marked data-long by rehypeTableCells)
// wraps at its separators, so short words keep their column wide enough to
// stay whole. Under 28rem (the details panel at its narrowest, a phone) any
// cell may break anywhere.
function MarkdownTable({ className, ...props }: { className?: string }) {
  return (
    <div className="@container my-4 first:mt-0 last:mb-0">
      <table
        className={cn(
          "w-full border-separate border-spacing-0 text-sm leading-5",
          className,
        )}
        {...props}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Interactive tables (the details panel)
// ---------------------------------------------------------------------------
// In the details panel an answer's tables become data tables. react-markdown
// hands the table override its rendered rows; each cell keeps its rendered
// content (links, citations, code, local times) and its hast node, which gives
// the plain text that sorting, filtering and export read.

type HastNode = {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
};

type RenderedElement = ReactElement<{ node?: HastNode; children?: ReactNode }>;

function hastText(node: HastNode | undefined): string {
  if (!node) return "";
  if (node.type === "text") return node.value ?? "";
  return (node.children ?? []).map(hastText).join("");
}

// The source values of the timestamps a cell holds (see localize-timestamps).
function hastTimes(node: HastNode | undefined): string[] {
  if (!node) return [];
  const own =
    node.tagName === "time" && typeof node.properties?.dateTime === "string"
      ? [node.properties.dateTime]
      : [];
  return own.concat(...(node.children ?? []).map(hastTimes));
}

const cellText = (node: HastNode | undefined) =>
  hastText(node).replace(/\s+/g, " ").trim();

const elementsOf = (nodes: ReactNode) =>
  Children.toArray(nodes).filter(isValidElement) as RenderedElement[];

function tableModel(
  children: ReactNode,
): { columns: DataTableColumn[]; rows: DataTableCell[][] } | null {
  const sections = elementsOf(children);
  const head = sections.find((section) => section.type === "thead");
  const body = sections.find((section) => section.type === "tbody");
  const headerCells = elementsOf(
    elementsOf(head?.props.children)[0]?.props.children,
  );
  if (headerCells.length === 0) return null;

  const columns = headerCells.map((cell): DataTableColumn => {
    const align = cell.props.node?.properties?.align;
    return {
      text: cellText(cell.props.node),
      align:
        align === "left" || align === "center" || align === "right"
          ? align
          : undefined,
    };
  });
  const rows = elementsOf(body?.props.children).map((row) => {
    const cells = elementsOf(row.props.children).map((cell): DataTableCell => {
      const times = hastTimes(cell.props.node);
      return {
        text: cellText(cell.props.node),
        dateTime: times.length === 1 ? times[0] : undefined,
        content: cell.props.children,
      };
    });
    // A GFM row is as wide as its header; keep it so whatever the source.
    return columns.map((_, c) => cells[c] ?? { text: "", content: null });
  });
  return { columns, rows };
}

function InteractiveTable(props: { children?: ReactNode; className?: string }) {
  const model = useMemo(() => tableModel(props.children), [props.children]);
  if (!model) return <MarkdownTable {...props} />;
  return (
    <DataTable
      columns={model.columns}
      rows={model.rows}
    />
  );
}

// Headings inside an answer sit one small step above the body text: a chat
// reply is not a document, so a top-level heading must not dwarf the thread.
// Body copy is Lexend Light; headings and emphasis step up in weight, never in
// slant (Lexend Deca has no italic).
const defaultComponents: any = {
  h1: ({ className, ...props }: { className?: string }) => (
    <h1
      className={cn(
        "mt-6 mb-2 scroll-m-20 text-lg leading-[26px] font-semibold tracking-[-0.01em] text-balance first:mt-0 last:mb-0",
        className,
      )}
      {...props}
    />
  ),
  h2: ({ className, ...props }: { className?: string }) => (
    <h2
      className={cn(
        "mt-5 mb-1.5 scroll-m-20 text-base leading-6 font-semibold text-balance first:mt-0 last:mb-0",
        className,
      )}
      {...props}
    />
  ),
  h3: ({ className, ...props }: { className?: string }) => (
    <h3
      className={cn(
        "mt-4 mb-1.5 scroll-m-20 text-[15px] font-semibold text-balance first:mt-0 last:mb-0",
        className,
      )}
      {...props}
    />
  ),
  h4: ({ className, ...props }: { className?: string }) => (
    <h4
      className={cn(
        "mt-4 mb-1.5 scroll-m-20 text-[15px] font-medium first:mt-0 last:mb-0",
        className,
      )}
      {...props}
    />
  ),
  h5: ({ className, ...props }: { className?: string }) => (
    <h5
      className={cn(
        "mt-4 mb-1 text-sm font-semibold first:mt-0 last:mb-0",
        className,
      )}
      {...props}
    />
  ),
  h6: ({ className, ...props }: { className?: string }) => (
    <h6
      className={cn(
        "text-muted-foreground mt-4 mb-1 text-sm font-semibold first:mt-0 last:mb-0",
        className,
      )}
      {...props}
    />
  ),
  p: ({ className, ...props }: { className?: string }) => (
    <p
      className={cn("my-3 max-w-[68ch] first:mt-0 last:mb-0", className)}
      {...props}
    />
  ),
  strong: ({ className, ...props }: { className?: string }) => (
    <strong
      className={cn("font-semibold", className)}
      {...props}
    />
  ),
  em: ({ className, ...props }: { className?: string }) => (
    <em
      className={cn("font-normal not-italic", className)}
      {...props}
    />
  ),
  a: ({
    className,
    children,
    ...props
  }: {
    className?: string;
    children?: ReactNode;
  }) => {
    const citation = CITATION_RE.exec(textOf(children));
    if (citation) {
      return (
        <a
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`Source ${citation[1]}`}
          className={cn("citation", className)}
          {...props}
        >
          {citation[1]}
        </a>
      );
    }
    return (
      <a
        target="_blank"
        rel="noopener noreferrer"
        className={cn(LINK_CLASS, className)}
        {...props}
      >
        {children}
      </a>
    );
  },
  blockquote: ({ className, ...props }: { className?: string }) => (
    <blockquote
      className={cn(
        "border-foreground text-muted-foreground my-3 border-l-2 pl-4 first:mt-0 last:mb-0",
        className,
      )}
      {...props}
    />
  ),
  ul: ({ className, ...props }: { className?: string }) => (
    <ul
      className={cn(
        "my-3 ml-5 max-w-[66ch] list-disc first:mt-0 last:mb-0 [&>li]:mt-1 [&>li]:pl-1",
        className,
      )}
      {...props}
    />
  ),
  ol: ({ className, ...props }: { className?: string }) => (
    <ol
      className={cn(
        "marker:text-muted-foreground my-3 ml-5 max-w-[66ch] list-decimal first:mt-0 last:mb-0 [&>li]:mt-1 [&>li]:pl-1",
        className,
      )}
      {...props}
    />
  ),
  hr: ({ className, ...props }: { className?: string }) => (
    <hr
      className={cn("border-border my-5 border-b", className)}
      {...props}
    />
  ),
  table: MarkdownTable,
  th: ({ className, ...props }: { className?: string }) => (
    <th
      className={cn(
        "bg-muted border-y border-l px-3 py-1.5 text-left text-[13px] font-medium [overflow-wrap:break-word] first:rounded-tl-[2px] last:rounded-tr-[14px] last:border-r data-long:[overflow-wrap:anywhere] @max-md:[overflow-wrap:anywhere] [&[align=center]]:text-center [&[align=right]]:text-right",
        className,
      )}
      {...props}
    />
  ),
  td: ({ className, ...props }: { className?: string }) => (
    <td
      className={cn(
        "border-b border-l px-3 py-1.5 text-left align-top [overflow-wrap:break-word] tabular-nums last:border-r data-long:[overflow-wrap:anywhere] @max-md:[overflow-wrap:anywhere] [&[align=center]]:text-center [&[align=right]]:text-right",
        className,
      )}
      {...props}
    />
  ),
  tr: ({ className, ...props }: { className?: string }) => (
    <tr
      className={cn(
        "m-0 p-0 [&:last-child>td:first-child]:rounded-bl-[2px] [&:last-child>td:last-child]:rounded-br-[2px]",
        className,
      )}
      {...props}
    />
  ),
  sup: ({ className, ...props }: { className?: string }) => (
    <sup
      className={cn("[&>a]:text-xs [&>a]:no-underline", className)}
      {...props}
    />
  ),
  time: LocalTime,
  pre: ({ className, ...props }: { className?: string }) => (
    <pre
      className={cn(
        "corner-step bg-foreground text-background my-3 max-w-4xl overflow-x-auto text-[13px] leading-5 first:mt-0 last:mb-0",
        className,
      )}
      {...props}
    />
  ),
  code: ({
    className,
    children,
    ...props
  }: {
    className?: string;
    children: React.ReactNode;
  }) => {
    const match = /language-(\w+)/.exec(className || "");

    if (match) {
      const language = match[1];
      const code = String(children).replace(/\n$/, "");

      return (
        <>
          <CodeHeader
            language={language}
            code={code}
          />
          <SyntaxHighlighter
            language={language}
            className={className}
          >
            {code}
          </SyntaxHighlighter>
        </>
      );
    }

    return (
      <code
        className={cn("rounded font-normal", className)}
        {...props}
      >
        {children}
      </code>
    );
  },
};

// The details panel's components: the same, except tables are data tables.
const interactiveComponents: any = {
  ...defaultComponents,
  table: InteractiveTable,
};

const MarkdownTextImpl: FC<{
  children: string;
  // Tables become sortable, filterable data tables (the details panel). Only
  // for a settled answer: a streaming table would re-sort as rows arrive.
  interactiveTables?: boolean;
}> = ({ children, interactiveTables = false }) => {
  const blocks = useMemo(() => splitMarkdownBlocks(children), [children]);
  const components = interactiveTables
    ? interactiveComponents
    : defaultComponents;
  return (
    <div className="markdown-content text-[15px] leading-6 font-light">
      {blocks.map((block, i) => (
        // Index keys are stable here: blocks only append (or the tail grows)
        // while an answer streams, so earlier entries keep their key/content.
        <MarkdownBlock
          key={i}
          content={block}
          components={components}
        />
      ))}
    </div>
  );
};

export const MarkdownText = memo(MarkdownTextImpl);

// ---------------------------------------------------------------------------
// Block-level memoization for streaming markdown
// ---------------------------------------------------------------------------
// Re-parsing the WHOLE answer through remark/rehype on every streamed update is
// O(n) per token — O(n²) over a stream — which makes long answers stutter. The
// source is instead split into stable top-level blocks (blank-line separated,
// fence-aware) and each block renders as its own memoized <ReactMarkdown>:
// while streaming only the growing tail block re-parses, and settled messages
// parse each block exactly once. react-markdown emits its elements without a
// wrapper node, so the flattened DOM under `.markdown-content` is identical to
// single-pass rendering (first:/last: margin selectors keep working).

// Plugin arrays are hoisted so every block render passes identical references.
// The math pipeline (remark-math + KaTeX) is only included when a block can
// actually contain math — most blocks have no `$` and skip that cost entirely.
const BASE_REMARK_PLUGINS = [remarkGfm];
const MATH_REMARK_PLUGINS = [remarkGfm, remarkMath];
// rehypeTableCells runs after the timestamps are wrapped, so it never splits one.
const BASE_REHYPE_PLUGINS = [rehypeLocalizeTimestamps, rehypeTableCells];
const MATH_REHYPE_PLUGINS = [
  rehypeKatex,
  rehypeLocalizeTimestamps,
  rehypeTableCells,
];

const MarkdownBlock = memo(function MarkdownBlock({
  content,
  components,
}: {
  content: string;
  // One of the two hoisted component maps, so the memo holds.
  components: typeof defaultComponents;
}) {
  const hasMath = content.includes("$");
  return (
    <ReactMarkdown
      remarkPlugins={hasMath ? MATH_REMARK_PLUGINS : BASE_REMARK_PLUGINS}
      rehypePlugins={hasMath ? MATH_REHYPE_PLUGINS : BASE_REHYPE_PLUGINS}
      components={components}
    >
      {content}
    </ReactMarkdown>
  );
});

const FENCE_RE = /^ {0,3}(`{3,}|~{3,})/;
const LIST_ITEM_RE = /^ {0,3}(?:[-*+]|\d{1,9}[.)])(?:\s|$)/;
const INDENT_CONTINUATION_RE = /^\s{2,}\S/;

/**
 * Split markdown into independently renderable blocks. Correctness rule: a
 * MERGE never changes CommonMark output (the joined text parses the same as it
 * did in the full document) but a bad SPLIT can — so splitting is conservative:
 *
 *  • split only at blank lines OUTSIDE fenced code (``` / ~~~) and `$$` math,
 *    where both stay part of one raw block until closed (an unclosed fence at
 *    the stream tail keeps the remainder as one block — same semantics as the
 *    full-document parse);
 *  • re-merge continuation blocks — a chunk starting with a list marker whose
 *    predecessor ends list-ish (loose lists keep their <p> wrapping and ordered
 *    numbering), or a chunk starting indented (lazy continuations, indented
 *    code) — so those constructs render exactly as before.
 */
function splitMarkdownBlocks(source: string): string[] {
  const rawBlocks: string[] = [];
  let current: string[] = [];
  let inFence = false;
  let fenceChar = "";
  let inMath = false;

  for (const line of source.split("\n")) {
    if (inFence) {
      current.push(line);
      const fence = line.match(FENCE_RE);
      if (fence && fence[1][0] === fenceChar) inFence = false;
      continue;
    }
    if (inMath) {
      current.push(line);
      if ((line.match(/\$\$/g)?.length ?? 0) % 2 === 1) inMath = false;
      continue;
    }
    const fence = line.match(FENCE_RE);
    if (fence) {
      inFence = true;
      fenceChar = fence[1][0];
      current.push(line);
      continue;
    }
    if (line.trim() === "") {
      if (current.length) {
        rawBlocks.push(current.join("\n"));
        current = [];
      }
      continue;
    }
    current.push(line);
    // An odd number of `$$` on a line opens (block) math that may span blank
    // lines until the closing `$$`. False positives (a lone literal "$$") only
    // merge blocks — which is always safe — never corrupt output.
    if ((line.match(/\$\$/g)?.length ?? 0) % 2 === 1) inMath = true;
  }
  if (current.length) rawBlocks.push(current.join("\n"));

  const blocks: string[] = [];
  for (const block of rawBlocks) {
    const prev = blocks[blocks.length - 1];
    let mergeWithPrev = false;
    if (prev !== undefined) {
      if (INDENT_CONTINUATION_RE.test(block)) {
        mergeWithPrev = true;
      } else if (LIST_ITEM_RE.test(block)) {
        const prevLastLine = prev.slice(prev.lastIndexOf("\n") + 1);
        mergeWithPrev =
          LIST_ITEM_RE.test(prevLastLine) ||
          INDENT_CONTINUATION_RE.test(prevLastLine);
      }
    }
    if (mergeWithPrev) {
      blocks[blocks.length - 1] = `${prev}\n\n${block}`;
    } else {
      blocks.push(block);
    }
  }
  return blocks;
}
