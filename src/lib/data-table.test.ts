import { describe, expect, it } from "vitest";
import {
  columnKind,
  hasMarkdownTable,
  parseNumber,
  rowMatches,
  sortOrder,
  toCsv,
  toTsv,
} from "./data-table";

const cells = (...texts: string[]) => texts.map((text) => ({ text }));

describe("parseNumber", () => {
  it.each([
    ["42", 42],
    ["-42", -42],
    ["−7", -7],
    ["1,234.5", 1234.5],
    ["$1,200", 1200],
    ["-$5", -5],
    ["12%", 12],
    [" 3.50 ", 3.5],
    [".5", 0.5],
  ])("reads %j as %d", (text, value) => {
    expect(parseNumber(text)).toBe(value);
  });

  it.each(["", "1,23", "1.2.3", "INC-10", "12 runs", "—", "0x1F"])(
    "leaves %j as text",
    (text) => {
      expect(parseNumber(text)).toBeNull();
    },
  );
});

describe("columnKind", () => {
  it("finds numbers, ignoring empty cells", () => {
    expect(columnKind(cells("7", "1,200", "—", "", "N/A", "85"))).toBe(
      "number",
    );
  });

  it("finds dates, from their text or a timestamp's source value", () => {
    expect(columnKind(cells("2026-11-30", "Nov 29, 2026", "12/01/2026"))).toBe(
      "date",
    );
    expect(
      columnKind([
        { text: "Nov 30, 09:15 EST", dateTime: "2026-11-30T14:15:00Z" },
        { text: "Nov 29, 08:00 EST", dateTime: "2026-11-29T13:00:00Z" },
      ]),
    ).toBe("date");
  });

  it("takes a column for text unless every value is one kind", () => {
    expect(columnKind(cells("7", "seven"))).toBe("text");
    expect(columnKind(cells("2026-11-30", "Run 7"))).toBe("text");
    expect(columnKind(cells("1", "2", "Run 7"))).toBe("text");
    expect(columnKind(cells("", "—"))).toBe("text");
  });
});

describe("sortOrder", () => {
  it("sorts numbers by value, both ways", () => {
    const column = cells("1,200", "85", "7");
    expect(sortOrder(column, "number", "ascending")).toEqual([2, 1, 0]);
    expect(sortOrder(column, "number", "descending")).toEqual([0, 1, 2]);
  });

  it("sorts text with natural numbering, ignoring case", () => {
    const column = cells("INC-100", "inc-9", "INC-10");
    expect(sortOrder(column, "text", "ascending")).toEqual([1, 2, 0]);
  });

  it("sorts dates by time", () => {
    const column = [
      { text: "Dec 1", dateTime: "2026-12-01T01:00:00Z" },
      { text: "Nov 30", dateTime: "2026-11-30T09:15:00Z" },
    ];
    expect(sortOrder(column, "date", "ascending")).toEqual([1, 0]);
  });

  it("puts empty cells last in either direction", () => {
    const column = cells("—", "b", "", "a");
    expect(sortOrder(column, "text", "ascending")).toEqual([3, 1, 0, 2]);
    expect(sortOrder(column, "text", "descending")).toEqual([1, 3, 0, 2]);
  });

  it("keeps equal rows in their order", () => {
    const column = cells("b", "a", "b", "a");
    expect(sortOrder(column, "text", "ascending")).toEqual([1, 3, 0, 2]);
  });
});

describe("rowMatches", () => {
  const row = ["nightly_load", "Failed", "Share went read-only"];

  it("keeps a row holding every word, in any cell, in any case", () => {
    expect(rowMatches(row, "")).toBe(true);
    expect(rowMatches(row, "  ")).toBe(true);
    expect(rowMatches(row, "failed")).toBe(true);
    expect(rowMatches(row, "NIGHTLY read-only")).toBe(true);
  });

  it("drops a row missing a word", () => {
    expect(rowMatches(row, "failed hourly")).toBe(false);
  });
});

describe("toCsv", () => {
  it("quotes what needs it and ends lines with CRLF", () => {
    expect(
      toCsv([
        ["Name", "Note"],
        ["a, b", 'say "hi"'],
        ["line\nbreak", " padded"],
      ]),
    ).toBe('Name,Note\r\n"a, b","say ""hi"""\r\n"line\nbreak"," padded"');
  });

  it("keeps a spreadsheet from running a cell as a formula", () => {
    expect(toCsv([["=1+2", "@SUM(A1)", "+x", "-x", "-42", "-1,200"]])).toBe(
      "'=1+2,'@SUM(A1),'+x,'-x,-42,\"-1,200\"",
    );
  });
});

describe("toTsv", () => {
  it("flattens tabs and line breaks inside cells", () => {
    expect(
      toTsv([
        ["A", "B"],
        ["one\ttwo", "three\nfour"],
      ]),
    ).toBe("A\tB\none two\tthree four");
  });
});

describe("hasMarkdownTable", () => {
  it.each([
    ["with outer pipes", "Runs:\n\n| A | B |\n| --- | :-: |\n| 1 | 2 |"],
    ["without outer pipes", "A | B\n--- | ---:\n1 | 2"],
    ["of one column", "| A |\n| --- |\n| 1 |"],
    ["after a closed fence", "```\ncode\n```\n\n| A | B |\n|---|---|"],
  ])("finds a table %s", (_, source) => {
    expect(hasMarkdownTable(source)).toBe(true);
  });

  it.each([
    ["plain text", "The load failed. The retry worked."],
    ["a rule", "Above\n\n---\n\nBelow"],
    ["a heading underline", "Title\n---"],
    ["a table in fenced code", "```md\n| A | B |\n| --- | --- |\n```"],
    ["a table in a tilde fence", "~~~\n| A | B |\n| --- | --- |\n~~~"],
    ["a delimiter row of the wrong width", "| A | B | C |\n| --- | --- |"],
  ])("finds none in %s", (_, source) => {
    expect(hasMarkdownTable(source)).toBe(false);
  });
});
