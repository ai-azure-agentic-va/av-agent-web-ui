import { render, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { APP_NAME } from "@/lib/app-config";
import { agentName, readOverview, type OverviewNode } from "@/lib/turn-overview";
import { TurnOverview } from "./turn-overview";

const RUN = "https://adf.azure.com/en/monitoring/pipelineruns/5b0012a8";
const ERROR = "[SCHEMA_NOT_FOUND] The schema demo_databricks.raw cannot be found";

const node = (label: string, fields: Partial<OverviewNode> = {}): OverviewNode => ({
  label,
  type: "",
  system: "",
  place: "",
  agent: "adf-agent",
  note: "",
  detail: "",
  url: "",
  failed: false,
  ...fields,
});

const ADF = { system: "Data Factory", place: "adf-orders-dev-eus2", agent: "adf-agent" };
const DBX = { system: "Databricks", place: "Dev", agent: "databricks-agent" };
const PATH = [
  node("pl_orders_etl", { ...ADF, type: "Pipeline run", note: "02:00-02:31 UTC", url: RUN }),
  node("RawLoad", { ...ADF, type: "Activity", note: "failed 3 of 3", failed: true, detail: ERROR }),
  node("1234567890123456", { ...DBX, type: "Job run", url: "javascript:alert(1)" }),
  node("02_load_orders", { ...DBX, type: "Notebook" }),
];

describe("readOverview", () => {
  it("keeps named stops and needs two to draw a map", () => {
    const read = readOverview({
      nodes: [node("Run", ADF), node("  "), "not a node", node("RawLoad", { failed: "yes" } as never)],
    });
    expect(read).toEqual({ nodes: [node("Run", ADF), node("RawLoad")] });
    expect(readOverview({ nodes: [node("Run")] })).toBeNull();
    // An overview drawn before the path format holds no stops.
    expect(readOverview({ headline: "Done", blocks: [] })).toBeNull();
    expect(readOverview(null)).toBeNull();
  });

  it("names agents as the app does", () => {
    expect(agentName("orchestrator")).toBe(APP_NAME);
    expect(agentName("servicenow-ticket-agent")).toBe("ServiceNow agent");
    expect(agentName("new-thing-agent")).toBe("New thing agent");
  });
});

describe("TurnOverview", () => {
  it("draws each system as a region with its place, agent and things, wired in order", () => {
    const { container } = render(<TurnOverview overview={{ nodes: PATH }} />);
    const regions = container.querySelectorAll("section");
    expect(regions).toHaveLength(2);
    const [adf, dbx] = [...regions].map((region) => within(region as HTMLElement));
    expect(adf.getByText("Data Factory")).toBeTruthy();
    expect(adf.getByText("adf-orders-dev-eus2")).toBeTruthy();
    expect(adf.getByText("ADF agent")).toBeTruthy();
    expect(adf.getAllByRole("listitem")).toHaveLength(2);
    expect(dbx.getByText("Databricks")).toBeTruthy();
    expect(dbx.getByText("Databricks agent")).toBeTruthy();
    expect(dbx.getAllByRole("listitem")).toHaveLength(2);
    // Kind and fact on one line; links only to http(s) pages.
    expect(adf.getByText("Pipeline run · 02:00-02:31 UTC")).toBeTruthy();
    expect(adf.getByRole("link", { name: "pl_orders_etl" }).getAttribute("href")).toBe(RUN);
    expect(dbx.queryByRole("link", { name: "1234567890123456" })).toBeNull();
    // Three wires: two inside the systems, one dashed between them.
    const wires = container.querySelectorAll("figure > div > svg > path");
    expect(wires).toHaveLength(3);
    expect([...wires].map((wire) => wire.getAttribute("stroke-dasharray"))).toEqual([null, "5 4", null]);
  });

  it("marks where it broke and puts the error at the foot of its system", () => {
    const { container } = render(<TurnOverview overview={{ nodes: PATH }} />);
    const adf = within(container.querySelectorAll("section")[0] as HTMLElement);
    expect(adf.getAllByText("Failed:")).toHaveLength(1);
    expect(adf.getByText("RawLoad failed")).toBeTruthy();
    expect(adf.getByText(ERROR)).toBeTruthy();
    const dbx = within(container.querySelectorAll("section")[1] as HTMLElement);
    expect(dbx.queryByText(/failed/)).toBeNull();
  });

  it("falls back to the agent's system, and shows a run id by its first characters", () => {
    const { container } = render(
      <TurnOverview
        overview={{
          nodes: [
            node("INC0001120", { agent: "servicenow-ticket-agent" }),
            node("5b0012a8-1c2d-4e5f-9a0b-123456789abc", { type: "Pipeline run" }),
          ],
        }}
      />,
    );
    const regions = [...container.querySelectorAll("section")];
    expect(regions.map((region) => region.getAttribute("aria-label"))).toEqual(["ServiceNow", "Data Factory"]);
    const run = within(regions[1] as HTMLElement).getByText("5b0012a8…");
    expect(run.getAttribute("title")).toBe("5b0012a8-1c2d-4e5f-9a0b-123456789abc");
  });
});

describe("the map's animation", () => {
  it("staggers each stop and wire by its place on the path", () => {
    const { container } = render(<TurnOverview overview={{ nodes: PATH }} />);
    const stops = [...container.querySelectorAll<HTMLElement>("li.map-stop")];
    expect(stops.map((stop) => stop.style.getPropertyValue("--i"))).toEqual(["0", "1", "2", "3"]);
    expect(stops[1].className).toContain("map-fail");
    const wires = [...container.querySelectorAll("figure > div > svg > path")];
    expect(wires.map((wire) => wire.getAttribute("class"))).toEqual(["map-wire", "map-wire-cross", "map-wire"]);
    expect(container.querySelectorAll(".map-region")).toHaveLength(2);
    expect(container.querySelectorAll(".map-callout")).toHaveLength(1);
  });
});
