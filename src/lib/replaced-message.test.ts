import type { Message } from "@langchain/langgraph-sdk";
import { describe, expect, it } from "vitest";
import { removal, without } from "./replaced-message";

describe("a replaced message", () => {
  it("is removed by a remove message in the run's input", () => {
    expect(removal("lc_run--a1")).toEqual({
      type: "remove",
      id: "lc_run--a1",
      content: "",
    });
  });

  it("leaves the messages shown while the run starts", () => {
    const messages = [
      { id: "h1", type: "human", content: "Why?" },
      { id: "a1", type: "ai", content: "Because." },
    ] as Message[];
    expect(without(messages, "a1").map((m) => m.id)).toEqual(["h1"]);
    expect(without(undefined, "a1")).toEqual([]);
  });
});
