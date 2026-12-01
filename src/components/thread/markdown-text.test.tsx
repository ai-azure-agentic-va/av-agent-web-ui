import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MarkdownText } from "./markdown-text";

const TABLE = [
  "| Trigger | Factory | ADF State | Business State | Starts pipeline(s) |",
  "| --- | --- | --- | --- | --- |",
  "| tr_daily | adf-fin | Stopped | Disabled | pl-100-00-ex--surveyco-daily-ingest_data |",
  "| TR_GONE | — | NOT FOUND | NOT FOUND | — |",
].join("\n");

describe("a markdown table in an answer", () => {
  it("renders as a table that never scrolls sideways", () => {
    const { container } = render(<MarkdownText>{TABLE}</MarkdownText>);
    const table = container.querySelector("table");
    expect(table).not.toBeNull();
    expect(table!.querySelectorAll("th")).toHaveLength(5);
    expect(table!.querySelectorAll("tbody tr")).toHaveLength(2);
    // Its wrapper is a size container for the narrow-width cell rule, not a
    // scroll box.
    const wrapper = table!.parentElement!;
    expect(wrapper.className).toContain("@container");
    expect(wrapper.className).not.toMatch(/overflow-x-(auto|scroll)/);
  });

  it("lets a long name wrap at its separators and keeps its text", () => {
    const { container } = render(<MarkdownText>{TABLE}</MarkdownText>);
    const cells = [...container.querySelectorAll("tbody td")];
    const long = cells.find((td) => td.textContent?.startsWith("pl-100"))!;
    expect(long.hasAttribute("data-long")).toBe(true);
    expect(long.querySelectorAll("wbr").length).toBeGreaterThan(0);
    expect(long.textContent).toBe("pl-100-00-ex--surveyco-daily-ingest_data");
    const short = cells.find((td) => td.textContent === "Stopped")!;
    expect(short.hasAttribute("data-long")).toBe(false);
  });

  it("still localizes a UTC time inside a cell", () => {
    const { container } = render(
      <MarkdownText>
        {
          "| Run | Status | Start |\n| --- | --- | --- |\n| r1 | Failed | 2026-11-30 09:00:00 UTC |"
        }
      </MarkdownText>,
    );
    const time = container.querySelector("td time");
    expect(time?.getAttribute("datetime")).toBe("2026-11-30T09:00:00Z");
  });
});
