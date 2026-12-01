import { describe, expect, it } from "vitest";
import { rehypeTableCells, softenLongTokens } from "./table-cells";

type Node = {
  type: string;
  tagName?: string;
  value?: string;
  children?: Node[];
  properties?: Record<string, unknown>;
};

const text = (value: string): Node => ({ type: "text", value });
const el = (tagName: string, ...children: Node[]): Node => ({
  type: "element",
  tagName,
  properties: {},
  children,
});
const shape = (nodes: Node[]) =>
  nodes.map((n) => (n.type === "text" ? n.value : `<${n.tagName}>`));

describe("softenLongTokens", () => {
  it("breaks a long token after each separator", () => {
    expect(
      shape(softenLongTokens("pl-100-00-ex--surveyco_daily ok")!),
    ).toEqual([
      "pl-",
      "<wbr>",
      "100-",
      "<wbr>",
      "00-",
      "<wbr>",
      "ex-",
      "<wbr>",
      "-",
      "<wbr>",
      "surveyco_",
      "<wbr>",
      "daily ok",
    ]);
  });

  it("leaves words and short ids alone", () => {
    expect(softenLongTokens("Stopped tr_daily 2026-11-30")).toBeNull();
  });

  it("keeps every character, in order", () => {
    const value =
      "run 3f2a1b4c-1234-11f1-9a7e-0242ac120002 failed at lnd/a/b.csv";
    const nodes = softenLongTokens(value)!;
    expect(nodes.map((n) => n.value ?? "").join("")).toBe(value);
  });

  it("still reports a long token with no separator in it", () => {
    expect(shape(softenLongTokens("0242ac1200020242ac")!)).toEqual([
      "0242ac1200020242ac",
    ]);
  });
});

describe("rehypeTableCells", () => {
  it("marks only the cells that hold a long token", () => {
    const long = el("td", text("pl_loansys_daily_payments_load"));
    const short = el("td", text("Failed"));
    const outside = el("p", text("pl_loansys_daily_payments_load"));
    const tree = el(
      "root",
      el("table", el("tbody", el("tr", long, short))),
      outside,
    );
    rehypeTableCells()(tree);
    expect(long.properties).toEqual({ dataLong: true });
    expect(shape(long.children!)).toEqual([
      "pl_",
      "<wbr>",
      "loansys_",
      "<wbr>",
      "daily_",
      "<wbr>",
      "payments_",
      "<wbr>",
      "load",
    ]);
    expect(short.properties).toEqual({});
    // Text outside a table is never touched.
    expect(shape(outside.children!)).toEqual(["pl_loansys_daily_payments_load"]);
  });

  it("softens text inside a link but not inside inline code", () => {
    const link = el("a", text("orders-data-factory-eastus2"));
    const code = el("code", text("abfss://lnd/loansys/daily_payments"));
    const linked = el("td", link);
    const coded = el("td", code);
    rehypeTableCells()(el("root", el("table", el("tr", linked, coded))));
    expect(linked.properties).toEqual({ dataLong: true });
    expect(shape(link.children!)).toContain("<wbr>");
    expect(coded.properties).toEqual({});
    expect(shape(code.children!)).toEqual(["abfss://lnd/loansys/daily_payments"]);
  });
});
