import { describe, expect, it } from "vitest";
import { stripFollowUpSection } from "./utils";

const ANSWER = "Found 2 incidents.\n\n1. INC1\n\n2. INC2";

describe("stripFollowUpSection", () => {
  it("removes the follow-up section so it can render as chips", () => {
    expect(
      stripFollowUpSection(
        `${ANSWER}\n\n## Want to explore further?\n- Show INC1\n- Show INC2`,
      ),
    ).toBe(ANSWER);
  });

  it("hides the follow-up heading while it is still streaming in", () => {
    // Shown and then removed, it jolted the answer up at the end of the turn.
    for (const partial of ["##", "## ", "## W", "## Want to exp", "### **Want"]) {
      expect(stripFollowUpSection(`${ANSWER}\n\n${partial}`)).toBe(ANSWER);
    }
  });

  it("hides a follow-up bullet whose text has not arrived yet", () => {
    // A bare marker rendered as an empty bullet, then vanished: once per question.
    const heading = `${ANSWER}\n\n## Want to explore further?`;
    for (const partial of ["-", "- ", "1.", "- Show INC1\n-", "- Show INC1\n- Show INC2\n- "]) {
      expect(stripFollowUpSection(`${heading}\n${partial}`)).toBe(ANSWER);
    }
  });

  it("keeps any other heading, and a prefix that is not the last line", () => {
    expect(stripFollowUpSection(`${ANSWER}\n\n## Why it failed`)).toBe(
      `${ANSWER}\n\n## Why it failed`,
    );
    expect(stripFollowUpSection(`## W\n${ANSWER}`)).toBe(`## W\n${ANSWER}`);
    expect(stripFollowUpSection(ANSWER)).toBe(ANSWER);
  });
});
