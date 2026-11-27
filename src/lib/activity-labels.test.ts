import { describe, expect, it } from "vitest";
import { ACTIVITY_LABELS, resolveToolActivity } from "./activity-labels";

const call = (name: string, args?: Record<string, unknown>) =>
  resolveToolActivity({ name, args });

describe("resolveToolActivity on the shared context", () => {
  it("labels every write as saving to context: writes go only to /context/", () => {
    for (const name of ["write_file", "edit_file"]) {
      expect(call(name, { file_path: "/context/tickets/INC1.json" })).toEqual(
        ACTIVITY_LABELS.context.write,
      );
    }
    expect(call("write_file")).toEqual(ACTIVITY_LABELS.context.write);
  });

  it("labels a read, listing or search in the folder as context", () => {
    expect(call("read_file", { file_path: "/context/adf/runs/r1.md" })).toEqual(
      ACTIVITY_LABELS.context.read,
    );
    expect(call("ls", { path: "/context" })).toEqual(
      ACTIVITY_LABELS.context.list,
    );
    expect(call("glob", { pattern: "*.md", path: "/context/adf" })).toEqual(
      ACTIVITY_LABELS.context.list,
    );
    expect(call("grep", { pattern: "INC1", path: "/context/" })).toEqual(
      ACTIVITY_LABELS.context.search,
    );
    expect(call("ls", { path: "/context" })?.done).toBe("Checked context");
  });

  it("keeps the file labels outside the folder", () => {
    expect(
      call("read_file", { file_path: "/skills/message-formatting/SKILL.md" }),
    ).toEqual(ACTIVITY_LABELS.tools.read_file);
    expect(call("ls", { path: "/" })).toEqual(ACTIVITY_LABELS.tools.ls);
    expect(call("grep", { pattern: "x", path: "/contextx" })).toEqual(
      ACTIVITY_LABELS.tools.grep,
    );
    expect(call("glob", { pattern: "*.md" })).toEqual(
      ACTIVITY_LABELS.tools.glob,
    );
  });

  it("leaves other tools and delegations as they were", () => {
    expect(call("ai_search_tool", { query: "x" })).toEqual(
      ACTIVITY_LABELS.tools.ai_search_tool,
    );
    expect(call("servicenow_list_tickets")).toEqual({
      running: "Using ServiceNow List Tickets…",
      done: "Used ServiceNow List Tickets",
    });
    expect(call("task", { subagent_type: "servicenow-ticket-agent" })).toEqual(
      ACTIVITY_LABELS.subagents["servicenow-ticket-agent"],
    );
  });
});
