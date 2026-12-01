"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ArrowDown,
  ArrowUp,
  CheckIcon,
  ChevronsUpDown,
  CopyIcon,
  DownloadIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { TooltipIconButton } from "@/components/thread/tooltip-icon-button";
import {
  type CellData,
  type SortDirection,
  columnKind,
  rowMatches,
  sortOrder,
  toCsv,
  toTsv,
} from "@/lib/data-table";
import { cn } from "@/lib/utils";

// An answer's table in the details panel, once the answer is in: sort by any
// column, filter the rows, copy the table or download it as CSV. It looks like
// the answer's own tables (Mist header row, stepped top-right corner) so the
// panel still reads as the answer. Rows are keyed by their place in the answer,
// so a sort moves the rows rather than redrawing them.

export interface DataTableColumn {
  text: string;
  align?: "left" | "center" | "right";
}

export interface DataTableCell extends CellData {
  /** The cell as the answer renders it: links, citations, code, times. */
  content: ReactNode;
}

// Fewer rows than this are read at a glance, so they get no filter.
const FILTER_MIN_ROWS = 6;
const COPIED_MS = 3000;

// A short value (an id, a status, a number, a time) stays on one line, so a
// tight panel never splits "INC-10" at its hyphen; the table scrolls sideways
// instead. Longer text wraps between words, and a token too long for any
// column (a pipeline or file name) may break anywhere.
const SHORT_TEXT = 24;
const LONG_TOKEN_RE = /\S{25,}/;
const wrapOf = (text: string) =>
  text.length <= SHORT_TEXT
    ? "whitespace-nowrap"
    : LONG_TOKEN_RE.test(text)
      ? "[overflow-wrap:anywhere]"
      : "[overflow-wrap:break-word]";

const TEXT_ALIGN = {
  left: "text-left",
  center: "text-center",
  right: "text-right",
} as const;
const BUTTON_ALIGN = {
  left: "justify-start text-left",
  center: "justify-center text-center",
  // The arrow goes before a right-aligned name, so the name lines up with
  // the numbers under it.
  right: "flex-row-reverse justify-start text-right",
} as const;

export function DataTable({
  columns,
  rows,
}: {
  columns: DataTableColumn[];
  rows: DataTableCell[][];
}) {
  const [sort, setSort] = useState<{
    column: number;
    direction: SortDirection;
  } | null>(null);
  const [query, setQuery] = useState("");
  // One message per sort for screen readers; the table itself is never live.
  const [announcement, setAnnouncement] = useState("");
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(copiedTimer.current), []);

  const kinds = useMemo(
    () => columns.map((_, c) => columnKind(rows.map((row) => row[c]))),
    [columns, rows],
  );
  const order = useMemo(
    () =>
      sort
        ? sortOrder(
            rows.map((row) => row[sort.column]),
            kinds[sort.column],
            sort.direction,
          )
        : rows.map((_, i) => i),
    [rows, kinds, sort],
  );
  const shown = useMemo(
    () =>
      order.filter((i) =>
        rowMatches(
          rows[i].map((cell) => cell.text),
          query,
        ),
      ),
    [order, rows, query],
  );

  // Numbers line up on the right unless the answer aligned the column itself.
  const alignOf = (c: number) =>
    columns[c].align ?? (kinds[c] === "number" ? "right" : "left");

  // The first press sorts ascending; pressing again flips it.
  const sortBy = (column: number) => {
    const direction: SortDirection =
      sort?.column === column && sort.direction === "ascending"
        ? "descending"
        : "ascending";
    setSort({ column, direction });
    setAnnouncement(`Sorted by ${columns[column].text}, ${direction}`);
  };

  const resetOrder = () => {
    setSort(null);
    setAnnouncement("Original order");
  };

  // What the person sees, in the order they see it, the header first.
  const visibleText = () => [
    columns.map((column) => column.text),
    ...shown.map((i) => rows[i].map((cell) => cell.text)),
  ];

  const copy = () => {
    if (!navigator.clipboard) return;
    void navigator.clipboard.writeText(toTsv(visibleText())).then(() => {
      setCopied(true);
      clearTimeout(copiedTimer.current);
      copiedTimer.current = setTimeout(() => setCopied(false), COPIED_MS);
    });
  };

  const download = () => {
    // The byte-order mark tells Excel the file is UTF-8.
    const blob = new Blob(["\uFEFF", toCsv(visibleText())], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "table.csv";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  };

  const count =
    shown.length === rows.length
      ? `${rows.length} ${rows.length === 1 ? "row" : "rows"}`
      : `${shown.length} of ${rows.length} rows`;
  const name = `Table: ${columns.map((column) => column.text).join(", ")}`;

  return (
    <div className="my-4 first:mt-0 last:mb-0">
      <div className="mb-2 flex flex-wrap items-center gap-x-1 gap-y-2">
        <p
          role="status"
          className="text-muted-foreground mr-auto text-xs"
        >
          {count}
        </p>
        {rows.length >= FILTER_MIN_ROWS && (
          <Input
            type="search"
            aria-label="Filter rows"
            placeholder="Filter rows"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="h-8 w-44 sm:text-[13px]"
          />
        )}
        {sort && (
          <Button
            variant="ghost"
            size="sm"
            onClick={resetOrder}
          >
            Original order
          </Button>
        )}
        <TooltipIconButton
          tooltip={copied ? "Copied" : "Copy table"}
          onClick={copy}
        >
          {copied ? <CheckIcon /> : <CopyIcon />}
        </TooltipIconButton>
        <TooltipIconButton
          tooltip="Download CSV"
          onClick={download}
        >
          <DownloadIcon />
        </TooltipIconButton>
      </div>
      <p
        role="status"
        className="sr-only"
      >
        {announcement}
      </p>
      {/* Scrolls sideways only for a table too wide for the panel even with
          its long text wrapped; it takes focus so the keyboard can scroll
          it. */}
      <div
        role="region"
        aria-label={name}
        tabIndex={0}
        className="focus-visible:ring-ring scrollbar-thin overflow-x-auto rounded-[2px] outline-none focus-visible:ring-2"
      >
        <table className="w-full border-separate border-spacing-0 text-sm leading-5">
          <thead>
            <tr>
              {columns.map((column, c) => {
                const sorted = sort?.column === c ? sort.direction : undefined;
                const Arrow =
                  sorted === "ascending"
                    ? ArrowUp
                    : sorted === "descending"
                      ? ArrowDown
                      : ChevronsUpDown;
                return (
                  <th
                    key={c}
                    scope="col"
                    aria-sort={sorted}
                    className="bg-muted border-y border-l p-0 align-bottom text-[13px] font-medium first:rounded-tl-[2px] last:rounded-tr-[14px] last:border-r"
                  >
                    {/* aria-description is a global attribute since ARIA
                        1.3, newer than the rule's list. It says the column
                        sorts without changing the name it is announced by. */}
                    {/* eslint-disable-next-line jsx-a11y/role-supports-aria-props */}
                    <button
                      type="button"
                      aria-description="Sortable"
                      onClick={() => sortBy(c)}
                      className={cn(
                        "focus-visible:ring-ring flex min-h-8 w-full items-center gap-1 rounded-[inherit] px-3 py-1.5 font-medium outline-none focus-visible:ring-2 focus-visible:ring-inset",
                        BUTTON_ALIGN[alignOf(c)],
                      )}
                    >
                      <span className={cn("min-w-0", wrapOf(column.text))}>
                        {column.text || (
                          <span className="sr-only">Column {c + 1}</span>
                        )}
                      </span>
                      <Arrow
                        aria-hidden="true"
                        className={cn(
                          "size-3.5 shrink-0",
                          !sorted && "text-muted-foreground opacity-60",
                        )}
                      />
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {shown.map((i) => (
              <tr
                key={i}
                className="[&:last-child>td:first-child]:rounded-bl-[2px] [&:last-child>td:last-child]:rounded-br-[2px]"
              >
                {rows[i].map((cell, c) => (
                  <td
                    key={c}
                    className={cn(
                      "border-b border-l px-3 py-1.5 align-top tabular-nums last:border-r",
                      TEXT_ALIGN[alignOf(c)],
                      wrapOf(cell.text),
                    )}
                  >
                    {cell.content}
                  </td>
                ))}
              </tr>
            ))}
            {shown.length === 0 && (
              <tr>
                <td
                  colSpan={columns.length}
                  className="text-muted-foreground rounded-b-[2px] border-x border-b px-3 py-3 text-center"
                >
                  No rows match “{query.trim()}”.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
