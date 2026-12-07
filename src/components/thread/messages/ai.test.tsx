import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { Message } from "@langchain/langgraph-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ThinkingStep } from "@/providers/Stream";
import { ACTIVITY_LABELS } from "@/lib/activity-labels";
import { APP_NAME } from "@/lib/app-config";
import { forgetOverviews } from "@/lib/turn-overview";
import {
  ArtifactContent,
  ArtifactProvider,
  ArtifactTitle,
  useArtifactOpen,
} from "../artifact";
import { AssistantMessage } from "./ai";

let stream: Record<string, unknown> = {};
vi.mock("@/providers/Stream", () => ({ useStreamContext: () => stream }));
let hideToolCalls = false;
vi.mock("@/providers/ClientConfig", () => ({
  useClientConfig: () => ({ hideToolCalls, enableFileUpload: false }),
}));

beforeEach(() => {
  hideToolCalls = false;
});

const DOC = {
  index: 1,
  title: "Nightly load runbook",
  url: "https://docs.example.com/nightly-load",
};
const ANSWER = [
  "The nightly load failed at the copy step after the share went read-only [1].",
  "",
  "The 04:10 retry succeeded, so the data is current.",
  "",
  "## Want to explore further?",
  "- Show me the failed runs",
].join("\n");
const SUMMARY = "The nightly load failed once and its retry succeeded [1].";

const searched: ThinkingStep = {
  key: "tool:t-1",
  label: "Searched knowledge base",
  startedAt: 0,
  endedAt: 0,
  durationMs: 2000,
};
const generating: ThinkingStep = {
  key: "gen:a-1",
  label: ACTIVITY_LABELS.generating.running,
  startedAt: 1,
};
const generated: ThinkingStep = {
  ...generating,
  label: ACTIVITY_LABELS.generating.done,
  endedAt: 1,
  durationMs: 1000,
};

function answer(kwargs: Record<string, unknown> = {}): Message {
  return {
    id: "a-1",
    type: "ai",
    content: ANSWER,
    additional_kwargs: kwargs,
  } as Message;
}

// The stream as AssistantMessage reads it: live while the answer is written,
// or settled with the turn's steps rebuilt from history.
function setStream(
  message: Message,
  live: boolean,
  summarizing = false,
  liveSummary = "",
) {
  stream = {
    summarizing,
    liveSummary,
    currentThreadId: "t-1",
    messages: [{ id: "q-1", type: "human", content: "What failed?" }, message],
    isLoading: live,
    liveHostAiId: live ? message.id : null,
    thinkingSteps: live ? [searched, generating] : [],
    historicalStepsMap: new Map([[message.id, [searched, generated]]]),
    citationDocumentsMap: new Map([[message.id, [DOC]]]),
    getMessagesMetadata: () => undefined,
    values: {},
    debugMap: {},
    lastDonePayload: null,
    liveThoughtExpanded: null,
    setLiveThoughtExpanded: vi.fn(),
    setBranch: vi.fn(),
    hasNoAIOrToolMessages: false,
  };
}

function PanelState() {
  const [open] = useArtifactOpen();
  return <p>{open ? "Panel open" : "Panel closed"}</p>;
}

// The conversation and the side panel, as Thread lays them out.
function Chat({
  message,
  live = false,
  gone = false,
}: {
  message: Message;
  live?: boolean;
  gone?: boolean;
}) {
  return (
    <ArtifactProvider>
      <div data-testid="conversation">
        {!gone && (
          <AssistantMessage
            message={message}
            isLoading={live}
            handleRegenerate={vi.fn()}
          />
        )}
      </div>
      <PanelState />
      <ArtifactTitle data-testid="panel-title" />
      <ArtifactContent data-testid="panel" />
    </ArtifactProvider>
  );
}

describe("a settled long answer with a summary", () => {
  it("shows the summary, with View details before the sources opening the full answer", () => {
    const message = answer({ answer_summary: SUMMARY });
    setStream(message, false);
    render(<Chat message={message} />);
    const conversation = screen.getByTestId("conversation");

    expect(within(conversation).getByText(/its retry succeeded/)).toBeTruthy();
    expect(within(conversation).queryByText(/went read-only/)).toBeNull();

    const details = screen.getByRole("button", { name: "View details" });
    expect(
      details.compareDocumentPosition(screen.getByText("Sources")) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    fireEvent.click(details);
    expect(details.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("Panel open")).toBeTruthy();
    expect(
      within(screen.getByTestId("panel-title")).getByText("Full response"),
    ).toBeTruthy();
    // The complete answer with live links, less its follow-up questions: they
    // are already the chips under the summary.
    const panel = screen.getByTestId("panel");
    expect(within(panel).getByText(/went read-only/)).toBeTruthy();
    expect(within(panel).queryByText("Want to explore further?")).toBeNull();
    expect(within(panel).queryByText("Show me the failed runs")).toBeNull();
    expect(
      within(panel)
        .getByRole("link", { name: "Source 1" })
        .getAttribute("href"),
    ).toBe(DOC.url);
    expect(within(conversation).queryByText(/went read-only/)).toBeNull();

    fireEvent.click(details);
    expect(details.getAttribute("aria-expanded")).toBe("false");
    expect(screen.getByText("Panel closed")).toBeTruthy();
  });
});

describe("an answer without a summary", () => {
  it.each([
    ["no summary", {}],
    ["a blank summary", { answer_summary: "  " }],
  ])(
    "shows the whole answer and no View details when it has %s",
    (_, kwargs) => {
      const message = answer(kwargs);
      setStream(message, false);
      render(<Chat message={message} />);

      expect(screen.getByText(/went read-only/)).toBeTruthy();
      expect(screen.queryByRole("button", { name: "View details" })).toBeNull();
    },
  );
});

describe("an answer with a table", () => {
  const TABLE_ANSWER = [
    "Three pipelines failed overnight [1].",
    "",
    "| Pipeline | Failures |",
    "| --- | ---: |",
    "| nightly_load | 3 |",
    "| hourly_sync | 12 |",
    "| backfill | 1 |",
  ].join("\n");
  const tableAnswer = () => ({ ...answer(), content: TABLE_ANSWER }) as Message;

  it("opens View details on the table as a data table, the chat's own unchanged", () => {
    const message = tableAnswer();
    setStream(message, false);
    render(<Chat message={message} />);
    const conversation = screen.getByTestId("conversation");

    // The chat shows the answer's own table, with nothing to press in it.
    expect(within(conversation).getByRole("table")).toBeTruthy();
    expect(
      within(conversation).queryByRole("button", { name: "Failures" }),
    ).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "View details" }));
    expect(
      within(screen.getByTestId("panel-title")).getByText("Full response"),
    ).toBeTruthy();
    const panel = screen.getByTestId("panel");
    fireEvent.click(within(panel).getByRole("button", { name: "Failures" }));
    const pipelines = within(panel)
      .getAllByRole("row")
      .slice(1)
      .map((row) => row.querySelector("td")?.textContent);
    expect(pipelines).toEqual(["backfill", "nightly_load", "hourly_sync"]);
  });

  it("gets no View details until the turn settles", () => {
    const message = tableAnswer();
    setStream(message, true);
    const { rerender } = render(
      <Chat
        message={message}
        live
      />,
    );
    expect(screen.queryByRole("button", { name: "View details" })).toBeNull();

    setStream(message, false);
    rerender(<Chat message={message} />);
    expect(screen.getByRole("button", { name: "View details" })).toBeTruthy();
  });
});

describe("a live answer", () => {
  // Hiding tool details (HIDE_TOOL_CALLS) never hides the answer.
  it.each([
    ["shown", false],
    ["hidden", true],
  ])(
    "is not shown while written with tool details %s, then settles once as its summary",
    (_, hidden) => {
      hideToolCalls = hidden;
      const message = answer({ answer_summary: SUMMARY });
      setStream(message, true);
      const { rerender } = render(
        <Chat
          message={message}
          live
        />,
      );

      // Only the running "Generating response…" step stands for it, the chain
      // open; none of the answer's text shows anywhere yet.
      expect(
        within(screen.getByRole("list")).getByText(generating.label),
      ).toBeTruthy();
      expect(screen.queryByText(/went read-only/)).toBeNull();
      expect(screen.queryByText(`${APP_NAME}:`)).toBeNull();
      expect(screen.queryByText(/its retry succeeded/)).toBeNull();
      expect(screen.queryByRole("button", { name: "View details" })).toBeNull();

      // The turn settles: the chain folds and the summary takes the answer slot.
      setStream(message, false);
      rerender(<Chat message={message} />);

      expect(
        screen
          .getByRole("button", { name: /Thought for/ })
          .getAttribute("aria-expanded"),
      ).toBe("false");
      expect(screen.queryByRole("list")).toBeNull();
      expect(screen.getByText(`${APP_NAME}:`)).toBeTruthy();
      expect(screen.getByText(/its retry succeeded/)).toBeTruthy();
      expect(screen.queryByText(/went read-only/)).toBeNull();
    },
  );
});

describe("a line written beside a tool call", () => {
  const NARRATION = "Next, correlate with ADF.";
  const step = {
    id: "a-0",
    type: "ai",
    content: [
      { type: "text", text: NARRATION },
      { type: "tool_use", id: "call-1", name: "task", input: {} },
    ],
    tool_calls: [{ id: "call-1", name: "task", args: {} }],
  } as Message;

  it("shows beside the live chain while its call runs", () => {
    setStream(step, true);
    render(
      <Chat
        message={step}
        live
      />,
    );
    expect(screen.getByText(NARRATION)).toBeTruthy();
  });

  // The chain and the answer now live on the turn's last AI message (a-1).
  it.each([
    ["the turn is still running", true],
    ["the turn has settled", false],
  ])(
    "is no message of its own once a later step hosts the chain and %s",
    (_, live) => {
      setStream(answer({ answer_summary: SUMMARY }), live);
      render(
        <Chat
          message={step}
          live={live}
        />,
      );
      expect(screen.queryByText(NARRATION)).toBeNull();
      expect(screen.getByTestId("conversation").textContent).toBe("");
    },
  );
});

describe("the full response panel", () => {
  it("closes when its answer goes away", () => {
    const message = answer({ answer_summary: SUMMARY });
    setStream(message, false);
    const { rerender } = render(<Chat message={message} />);

    fireEvent.click(screen.getByRole("button", { name: "View details" }));
    expect(screen.getByText("Panel open")).toBeTruthy();

    rerender(
      <Chat
        message={message}
        gone
      />,
    );
    expect(screen.getByText("Panel closed")).toBeTruthy();
  });
});

describe("a finished answer whose summary is being written", () => {
  it("says so on the running step, one bead, until the turn settles", () => {
    const message = answer();
    setStream(message, true, true);
    const { rerender } = render(
      <Chat
        message={message}
        live
      />,
    );
    // The running step's own label, not a second line under it.
    const steps = within(screen.getByRole("list"));
    expect(steps.getByText(ACTIVITY_LABELS.summarizing)).toBeTruthy();
    expect(steps.queryByText(generating.label)).toBeNull();
    expect(screen.getAllByRole("listitem")).toHaveLength(2);

    setStream(message, true, false);
    rerender(
      <Chat
        message={message}
        live
      />,
    );
    expect(
      within(screen.getByRole("list")).queryByText(ACTIVITY_LABELS.summarizing),
    ).toBeNull();
    expect(
      within(screen.getByRole("list")).getByText(generating.label),
    ).toBeTruthy();
  });
});

describe("a summary being written", () => {
  it("shows as it is written, under the running step, where it stays", () => {
    const message = answer();
    setStream(message, true, true, "The nightly load failed once");
    const { rerender } = render(
      <Chat
        message={message}
        live
      />,
    );
    const conversation = screen.getByTestId("conversation");
    expect(
      within(screen.getByRole("list")).getByText(ACTIVITY_LABELS.summarizing),
    ).toBeTruthy();
    expect(
      within(conversation).getByText(/The nightly load failed once/),
    ).toBeTruthy();
    // The full answer is still not shown.
    expect(within(conversation).queryByText(/went read-only/)).toBeNull();

    setStream(message, true, true, SUMMARY);
    rerender(
      <Chat
        message={message}
        live
      />,
    );
    // Its citations link as the settled summary's do.
    expect(
      within(conversation)
        .getByRole("link", { name: "Source 1" })
        .getAttribute("href"),
    ).toBe(DOC.url);

    // Not kept: the slot goes, and the full answer shows when the turn settles.
    setStream(message, true, true, "");
    rerender(
      <Chat
        message={message}
        live
      />,
    );
    expect(within(conversation).queryByText(/its retry succeeded/)).toBeNull();
    expect(within(conversation).queryByText(/went read-only/)).toBeNull();
  });

  it("is not shown before the summarizing step", () => {
    const message = answer();
    setStream(message, true, false, "Stale text");
    render(
      <Chat
        message={message}
        live
      />,
    );
    expect(screen.queryByText("Stale text")).toBeNull();
  });
});

describe("an answer with an overview", () => {
  const OVERVIEW = {
    nodes: [
      {
        label: "pl_nightly_load",
        type: "Pipeline run",
        system: "Data Factory",
        place: "adf-nightly",
        agent: "adf-agent",
        note: "",
        detail: "",
        url: "",
        failed: false,
      },
      {
        label: "CopyShare",
        type: "Activity",
        system: "Data Factory",
        place: "adf-nightly",
        agent: "adf-agent",
        note: "",
        detail: "Stopped at the copy step",
        url: "",
        failed: true,
      },
    ],
  };

  function respond(...bodies: [number, unknown][]) {
    const fetchMock = vi.fn();
    for (const [status, body] of bodies) {
      fetchMock.mockResolvedValueOnce({
        ok: status === 200,
        status,
        json: async () => body,
      });
    }
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  beforeEach(() => {
    forgetOverviews();
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("opens View details on the overview, above the full response, once it is drawn", async () => {
    const fetchMock = respond(
      [200, { status: "pending", overview: null }],
      [200, { status: "ready", overview: OVERVIEW }],
    );
    // No summary: a short answer of a complex turn still gets View details.
    const message = answer({ overview: true });
    setStream(message, false);
    render(<Chat message={message} />);
    expect(fetchMock).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "View details" }));
    });
    expect(fetchMock).toHaveBeenCalledWith("/api/overviews/t-1/a-1", {
      cache: "no-store",
    });
    expect(
      within(screen.getByTestId("panel-title")).getByText("Details"),
    ).toBeTruthy();
    const panel = screen.getByTestId("panel");
    expect(within(panel).getByText(ACTIVITY_LABELS.overview)).toBeTruthy();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(within(panel).queryByText(ACTIVITY_LABELS.overview)).toBeNull();
    const diagram = within(panel).getByRole("figure");
    expect(
      within(diagram).getAllByText("pl_nightly_load").length,
    ).toBeGreaterThan(0);
    expect(
      within(diagram).getAllByText(/Stopped at the copy step/).length,
    ).toBeGreaterThan(0);
    const full = within(panel).getByRole("heading", { name: "Full response" });
    expect(
      diagram.compareDocumentPosition(full) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(within(panel).getByText(/went read-only/)).toBeTruthy();

    // Settled: closing and opening again does not ask again, and draws the
    // map afresh, so it plays its entrance every time.
    fireEvent.click(screen.getByRole("button", { name: "View details" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "View details" }));
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const again = within(panel).getByRole("figure");
    expect(again).not.toBe(diagram);
    expect(
      within(again).getAllByText("pl_nightly_load").length,
    ).toBeGreaterThan(0);
  });

  it("shows only the full response when there is none to show", async () => {
    respond([404, {}]);
    const message = answer({ overview: true, answer_summary: SUMMARY });
    setStream(message, false);
    render(<Chat message={message} />);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "View details" }));
    });
    const panel = screen.getByTestId("panel");
    expect(
      within(screen.getByTestId("panel-title")).getByText("Full response"),
    ).toBeTruthy();
    expect(within(panel).queryByText(ACTIVITY_LABELS.overview)).toBeNull();
    expect(
      within(panel).queryByRole("heading", { name: "Full response" }),
    ).toBeNull();
    expect(within(panel).getByText(/went read-only/)).toBeTruthy();
  });

  it("stops waiting after 45 seconds", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ status: "pending", overview: null }),
    });
    vi.stubGlobal("fetch", fetchMock);
    const message = answer({ overview: true });
    setStream(message, false);
    render(<Chat message={message} />);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "View details" }));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(46_000);
    });
    const calls = fetchMock.mock.calls.length;
    expect(calls).toBeGreaterThan(20);
    expect(
      within(screen.getByTestId("panel")).queryByText(ACTIVITY_LABELS.overview),
    ).toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(fetchMock.mock.calls.length).toBe(calls);
  });
});

describe("regenerating an answer", () => {
  it("hands over the answer it replaces", () => {
    const message = answer({ answer_summary: SUMMARY });
    setStream(message, false);
    const regenerate = vi.fn();
    render(
      <ArtifactProvider>
        <AssistantMessage
          message={message}
          isLoading={false}
          handleRegenerate={regenerate}
        />
      </ArtifactProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Regenerate" }));
    expect(regenerate).toHaveBeenCalledWith(message.id);
  });
});
