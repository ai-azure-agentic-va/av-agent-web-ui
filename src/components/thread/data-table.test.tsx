import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MarkdownText } from "./markdown-text";

// An answer's table as the agent writes it: an id column that only sorts
// naturally, a status column with a gap, formatted numbers and the backend's
// UTC times (which render as local <time> elements, and sort by their value).
const TABLE = [
  "Overnight runs:",
  "",
  "| Run | Status | Duration (s) | Started |",
  "| --- | --- | --- | --- |",
  "| [INC-10](https://example.com/10) | Failed | 1,200 | 2026-11-30 09:15 UTC |",
  "| INC-9 | Succeeded | 85 | 2026-11-29 08:00 UTC |",
  "| INC-100 | — | 7 | 2026-12-01 01:00 UTC |",
  "| INC-2 | Failed | 300 | 2026-11-28 23:15 UTC |",
  "| INC-31 | Succeeded | 42 | 2026-11-30 02:00 UTC |",
  "| INC-4 | Succeeded | 9,999 | 2026-11-27 12:00 UTC |",
].join("\n");

function panelTable() {
  render(<MarkdownText interactiveTables>{TABLE}</MarkdownText>);
  return screen.getByRole("table");
}

// The Run column, top to bottom.
function runs() {
  return within(screen.getByRole("table"))
    .getAllByRole("row")
    .slice(1)
    .map((row) => row.querySelector("td")?.textContent);
}

const sortButton = (name: string) => screen.getByRole("button", { name });

describe("an answer's table in the chat", () => {
  it("stays the answer's own table", () => {
    render(<MarkdownText>{TABLE}</MarkdownText>);
    expect(screen.getByRole("table")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("searchbox")).toBeNull();
  });
});

describe("an answer's table in the details panel", () => {
  it("keeps the answer's rows, links and order until a column is sorted", () => {
    const table = panelTable();
    expect(runs()).toEqual([
      "INC-10",
      "INC-9",
      "INC-100",
      "INC-2",
      "INC-31",
      "INC-4",
    ]);
    expect(within(table).getByRole("link", { name: "INC-10" })).toBeTruthy();
    expect(
      table.querySelector("time[datetime='2026-11-30T09:15:00Z']"),
    ).toBeTruthy();
    expect(table.querySelector("[aria-sort]")).toBeNull();
    expect(screen.getByText("6 rows")).toBeTruthy();
    // The region scrolls a table too wide to fit, and is named by its columns.
    expect(
      screen.getByRole("region", {
        name: "Table: Run, Status, Duration (s), Started",
      }),
    ).toBeTruthy();
  });

  it("sorts ids naturally, then flips on a second press", () => {
    const table = panelTable();
    fireEvent.click(sortButton("Run"));
    expect(runs()).toEqual([
      "INC-2",
      "INC-4",
      "INC-9",
      "INC-10",
      "INC-31",
      "INC-100",
    ]);
    expect(sortButton("Run").closest("th")?.getAttribute("aria-sort")).toBe(
      "ascending",
    );

    fireEvent.click(sortButton("Run"));
    expect(runs()[0]).toBe("INC-100");
    expect(sortButton("Run").closest("th")?.getAttribute("aria-sort")).toBe(
      "descending",
    );
    expect(table.querySelectorAll("[aria-sort]")).toHaveLength(1);
    expect(screen.getByText("Sorted by Run, descending")).toBeTruthy();
  });

  it("sorts formatted numbers by value and right-aligns them", () => {
    panelTable();
    fireEvent.click(sortButton("Duration (s)"));
    expect(runs()).toEqual([
      "INC-100",
      "INC-31",
      "INC-9",
      "INC-2",
      "INC-10",
      "INC-4",
    ]);
    const cell = screen.getByText("9,999").closest("td");
    expect(cell?.className).toContain("text-right");
  });

  it("sorts times by when they happened", () => {
    panelTable();
    fireEvent.click(sortButton("Started"));
    expect(runs()).toEqual([
      "INC-4",
      "INC-2",
      "INC-9",
      "INC-31",
      "INC-10",
      "INC-100",
    ]);
  });

  it("keeps empty cells last whichever way it sorts", () => {
    panelTable();
    fireEvent.click(sortButton("Status"));
    expect(runs().at(-1)).toBe("INC-100");
    fireEvent.click(sortButton("Status"));
    expect(runs().at(-1)).toBe("INC-100");
  });

  it("moves the rows rather than redrawing them", () => {
    panelTable();
    const row = screen.getByText("INC-31").closest("tr");
    fireEvent.click(sortButton("Run"));
    expect(screen.getByText("INC-31").closest("tr")).toBe(row);
  });

  it("goes back to the answer's order", () => {
    const table = panelTable();
    fireEvent.click(sortButton("Run"));
    fireEvent.click(screen.getByRole("button", { name: "Original order" }));
    expect(runs()[0]).toBe("INC-10");
    expect(table.querySelector("[aria-sort]")).toBeNull();
    expect(screen.queryByRole("button", { name: "Original order" })).toBeNull();
  });

  it("filters rows by every word typed, and says when none match", () => {
    panelTable();
    const filter = screen.getByRole("searchbox", { name: "Filter rows" });

    fireEvent.change(filter, { target: { value: "failed inc-1" } });
    expect(runs()).toEqual(["INC-10"]);
    expect(screen.getByText("1 of 6 rows")).toBeTruthy();

    fireEvent.change(filter, { target: { value: "cancelled" } });
    expect(screen.getByText("No rows match “cancelled”.")).toBeTruthy();
    expect(screen.getByText("0 of 6 rows")).toBeTruthy();
  });

  it("gives a short table no filter", () => {
    render(
      <MarkdownText interactiveTables>
        {"| A | B |\n| --- | --- |\n| 1 | 2 |"}
      </MarkdownText>,
    );
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(screen.getByText("1 row")).toBeTruthy();
  });

  it("copies the rows shown, in their order, as TSV", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    panelTable();
    fireEvent.click(sortButton("Duration (s)"));
    fireEvent.change(screen.getByRole("searchbox"), {
      target: { value: "succeeded" },
    });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Copy table" }));
    });
    expect(writeText).toHaveBeenCalledWith(
      [
        "Run\tStatus\tDuration (s)\tStarted",
        "INC-31\tSucceeded\t42\t2026-11-30 02:00 UTC",
        "INC-9\tSucceeded\t85\t2026-11-29 08:00 UTC",
        "INC-4\tSucceeded\t9,999\t2026-11-27 12:00 UTC",
      ].join("\n"),
    );
    expect(screen.getByRole("button", { name: "Copied" })).toBeTruthy();
  });

  it("downloads the rows shown as CSV", async () => {
    let blob: Blob | undefined;
    vi.stubGlobal("URL", {
      ...URL,
      createObjectURL: (value: Blob) => {
        blob = value;
        return "blob:table";
      },
      revokeObjectURL: vi.fn(),
    });
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => {});
    panelTable();
    fireEvent.change(screen.getByRole("searchbox"), {
      target: { value: "1,200" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Download CSV" }));
    expect(click).toHaveBeenCalledOnce();
    const link = click.mock.contexts[0] as HTMLAnchorElement;
    expect(link.download).toBe("table.csv");
    expect(blob?.type).toBe("text/csv;charset=utf-8");
    // ignoreBOM keeps the byte-order mark, which tells Excel the file is UTF-8.
    const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(
      await blob!.arrayBuffer(),
    );
    expect(text).toBe(
      '\uFEFFRun,Status,Duration (s),Started\r\nINC-10,Failed,"1,200",2026-11-30 09:15 UTC',
    );
    click.mockRestore();
  });
});
