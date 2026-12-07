import { useStreamContext, ThinkingStep } from "@/providers/Stream";
import { useClientConfig } from "@/providers/ClientConfig";
import { Message } from "@langchain/langgraph-sdk";
import {
  getContentString,
  stripFollowUpSection,
  linkifyCitations,
  hasInlineCitation,
  citedIndices,
} from "../utils";
import { DocumentsAnalyzed } from "./documents-analyzed";
import { BranchSwitcher, CommandBar } from "./shared";
import { MarkdownText } from "../markdown-text";
import { LoadExternalComponent } from "@langchain/langgraph-sdk/react-ui";
import { Fragment } from "react/jsx-runtime";
import { isAgentInboxInterruptSchema } from "@/lib/agent-inbox-interrupt";
import { ThreadView } from "../agent-inbox";
import { GenericInterruptView } from "./generic-interrupt";
import { useArtifact } from "../artifact";
import {
  ReactNode,
  useDeferredValue,
  useEffect,
  useMemo,
  useState,
} from "react";
import { PanelRightOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { MessageFeedback } from "@/components/thread/feedback";
import { DebugSection } from "./debug-section";
import { ACTIVITY_LABELS } from "@/lib/activity-labels";
import { PendingLine, TurnChain, TURN_GUTTER } from "../turn-chain";
import { TurnOverview } from "../turn-overview";
import { useTurnOverview } from "@/lib/turn-overview";
import { hasMarkdownTable } from "@/lib/data-table";
import { AgentMark } from "../speaker";
import { cn } from "@/lib/utils";
import { APP_NAME } from "@/lib/app-config";

function CustomComponent({
  message,
  thread,
}: {
  message: Message;
  thread: ReturnType<typeof useStreamContext>;
}) {
  const artifact = useArtifact();
  const { values } = useStreamContext();
  const customComponents = values.ui?.filter(
    (ui) => ui.metadata?.message_id === message.id,
  );

  if (!customComponents?.length) return null;
  return (
    <Fragment key={message.id}>
      {customComponents.map((customComponent) => (
        <LoadExternalComponent
          key={customComponent.id}
          stream={thread as any}
          message={customComponent}
          meta={{ ui: customComponent, artifact }}
        />
      ))}
    </Fragment>
  );
}

interface InterruptProps {
  interrupt?: unknown;
  isLastMessage: boolean;
  hasNoAIOrToolMessages: boolean;
}

function Interrupt({
  interrupt,
  isLastMessage,
  hasNoAIOrToolMessages,
}: InterruptProps) {
  const fallbackValue = Array.isArray(interrupt)
    ? (interrupt as Record<string, any>[])
    : (((interrupt as { value?: unknown } | undefined)?.value ??
        interrupt) as Record<string, any>);

  return (
    <>
      {isAgentInboxInterruptSchema(interrupt) &&
        (isLastMessage || hasNoAIOrToolMessages) && (
          <ThreadView interrupt={interrupt} />
        )}
      {interrupt &&
      !isAgentInboxInterruptSchema(interrupt) &&
      (isLastMessage || hasNoAIOrToolMessages) ? (
        <GenericInterruptView interrupt={fallbackValue} />
      ) : null}
    </>
  );
}

export function AssistantMessage({
  message,
  isLoading,
  handleRegenerate,
}: {
  message: Message | undefined;
  isLoading: boolean;
  handleRegenerate: (replacedId: string | undefined) => void;
}) {
  // Stable identity for the message content so the memos below don't re-run
  // every render (the `?? []` fallback would otherwise be a fresh array each time).
  const content = useMemo(() => message?.content ?? [], [message?.content]);
  // Strip the "Want to explore further?" section — it renders as chips below.
  // Memoized on the raw content so this (and the markdown linkify below) is not
  // recomputed on every streamed token for messages whose content is unchanged.
  const contentString = useMemo(
    () => stripFollowUpSection(getContentString(content)),
    [content],
  );
  // Tool inputs and outputs are an internal/debug surface, shown inside the
  // chain's steps. Controlled solely by the HIDE_TOOL_CALLS env var.
  const { hideToolCalls } = useClientConfig();

  const thread = useStreamContext();
  const isLastMessage =
    thread.messages[thread.messages.length - 1]?.id === message?.id;
  // Hoisted to the provider (computed once per messages change) — reading the
  // precomputed flag avoids an O(n) scan here on every streamed token.
  const hasNoAIOrToolMessages = thread.hasNoAIOrToolMessages;
  const meta = message ? thread.getMessagesMetadata(message) : undefined;
  const threadInterrupt = thread.interrupt;

  const hasToolCalls =
    !!message &&
    "tool_calls" in message &&
    !!message.tool_calls &&
    message.tool_calls.length > 0;
  // During streaming an Anthropic tool call can live only in `tool_use`
  // content blocks while `tool_calls` is still empty.
  const hasAnthropicToolCalls =
    Array.isArray(content) &&
    content.some(
      (c) =>
        !!c &&
        typeof c === "object" &&
        (c as { type?: string }).type === "tool_use",
    );
  const isToolResult = message?.type === "tool";
  // Cumulative referenced sources for THIS answer — and the set inline [n] markers
  // resolve against. The backend numbers documents append-only across the WHOLE
  // conversation, so an answer's own set is already the running list as of that
  // turn; a turn that searched nothing falls back to the nearest preceding answer's
  // list so any carried-forward [n] markers still link. Feeds the inline-citation
  // linkify, and the panel — but the panel renders only when this answer actually
  // cites into the list (see showReferencedSources below); a turn whose text cites
  // nothing shows no panel even though this fallback set is non-empty.
  // O(1) lookup into the map the provider rebuilds once per messages change
  // (previously an O(n) backward scan per message per streamed token).
  const citationDocuments = message?.id
    ? thread.citationDocumentsMap.get(message.id)
    : undefined;
  const debug = message?.id ? thread.debugMap?.[message.id] : undefined;

  // Host the LIVE activity disclosure on the current turn's last AI message, so
  // it holds the streaming answer in the same slot the settled "Thought for
  // Ns" disclosure will occupy — no position jump when the run finishes.
  // The last-AI-id scan is hoisted to the provider (thread.liveHostAiId).
  const showLiveThought =
    thread.isLoading &&
    message?.id === thread.liveHostAiId &&
    thread.thinkingSteps.length > 0;
  // The answer is in and its summary is being written: the run's last seconds.
  const summarizing =
    thread.summarizing &&
    thread.isLoading &&
    message?.id === thread.liveHostAiId;
  // Then the running step says so ("Summarizing response…"), its clock
  // running on: one bead and one label, never a second bead under it.
  const liveSteps = useMemo(() => {
    const steps = thread.thinkingSteps;
    let at = steps.length - 1;
    while (at >= 0 && steps[at].endedAt !== undefined) at -= 1;
    if (!summarizing || at < 0) return steps;
    return steps.map((step, i) =>
      i === at ? { ...step, label: ACTIVITY_LABELS.summarizing } : step,
    );
  }, [summarizing, thread.thinkingSteps]);
  // The host of the live chain is not animated in as a message: its chain's
  // steps rise in themselves, and the host changes as each tool call lands.
  // Decided once at mount so the class never toggles mid-life (which would
  // replay the animation when the turn settles).
  const [animateIn] = useState(() => !showLiveThought);

  // For every COMPLETED turn (this session or opened from history), the trace is
  // rebuilt from the turn's messages + their checkpoint timestamps — consistent
  // everywhere (durations come from created_at) and needs no sealed session
  // state. The per-answer derivation lives in the provider's historicalStepsMap
  // (one O(n) pass per messages change); only a turn's answer message has an
  // entry, so this stays an O(1) lookup per render.
  const historicalSteps =
    !isToolResult && !showLiveThought && message?.id
      ? (thread.historicalStepsMap.get(message.id) ?? null)
      : null;

  // Citation-linked markdown source. Memoized so the regex linkify only re-runs
  // when this message's content or its documents change — not every render of an
  // unrelated streaming turn. During streaming `documents` is empty, so this is
  // just the raw content; once documents arrive the `[n]` markers become links.
  const linkedContent = useMemo(
    () => linkifyCitations(contentString, citationDocuments),
    [contentString, citationDocuments],
  );

  // Deferring the markdown source keeps the browser responsive while an answer
  // streams: re-parsing the whole (growing) markdown every token is O(n) per
  // token / O(n²) over the turn and runs synchronously, which otherwise
  // saturates the main thread and freezes all input (e.g. the disclosure arrow).
  // useDeferredValue renders the expensive markdown at low priority, so urgent
  // updates — clicks, scrolling — can interrupt it. Settled messages are
  // unaffected (their content never changes, so deferred === current).
  const deferredContent = useDeferredValue(linkedContent);

  // A long answer's summary, added by the backend to this same message once the
  // answer is done (content stays the full answer). The settled answer shows
  // it, and "View details" opens the complete answer in the side panel.
  const summary = message?.additional_kwargs?.answer_summary;
  const linkedSummary = useMemo(
    () =>
      typeof summary === "string" && summary.trim()
        ? linkifyCitations(summary, citationDocuments)
        : null,
    [summary, citationDocuments],
  );
  const liveSummaryText = summarizing ? thread.liveSummary : "";
  const liveLinkedSummary = useMemo(
    () =>
      liveSummaryText.trim()
        ? linkifyCitations(liveSummaryText, citationDocuments)
        : null,
    [liveSummaryText, citationDocuments],
  );
  // A complex turn's overview, drawn by the backend after the turn and fetched
  // when View details opens. It goes above the full response in the panel.
  const hasOverview = message?.additional_kwargs?.overview === true;
  // An answer's tables open in the panel as data tables (sort, filter, copy,
  // CSV), so an answer with one gets View details too. Looked for once the
  // answer is in, not on every streamed token: View details waits for it.
  const streaming = isLoading && isLastMessage;
  const hasTable = useMemo(
    () => !streaming && hasMarkdownTable(contentString),
    [streaming, contentString],
  );
  const hasDetails = !!linkedSummary || hasOverview || hasTable;
  // The panel shows the answer as written, less its follow-up questions: they
  // are already the chips under the answer.
  const fullLinked = useMemo(
    () =>
      hasDetails
        ? linkifyCitations(
            stripFollowUpSection(getContentString(content)),
            citationDocuments,
          )
        : "",
    [hasDetails, content, citationDocuments],
  );
  const [FullResponse, { open: detailsOpen, setOpen: setDetailsOpen }] =
    useArtifact();
  // Each opening of the panel draws this answer's map afresh.
  const [openings, setOpenings] = useState(0);
  const [wasOpen, setWasOpen] = useState(detailsOpen);
  if (detailsOpen !== wasOpen) {
    setWasOpen(detailsOpen);
    if (detailsOpen) setOpenings((count) => count + 1);
  }
  const overview = useTurnOverview(
    thread.currentThreadId,
    message?.id,
    hasOverview && detailsOpen,
  );
  const showOverview = hasOverview && overview?.status !== "none";

  // Only surface the cumulative "Referenced Sources" panel when THIS answer
  // actually cites into it — i.e. its text carries at least one inline `[n]`
  // marker that resolves to a referenced document. A turn that renders text
  // without citing anything (a follow-up reformat that ran no search of its own,
  // or a plain reply) no longer drags the whole running source list forward.
  const showReferencedSources = useMemo(
    () =>
      contentString.length > 0 &&
      !!citationDocuments &&
      citationDocuments.length > 0 &&
      hasInlineCitation(contentString, citationDocuments),
    [contentString, citationDocuments],
  );

  // The numbers this answer actually cites, in reading order: the credit strap
  // leads with these rather than the whole running list.
  const cited = useMemo(
    () =>
      showReferencedSources
        ? citedIndices(contentString, citationDocuments)
        : [],
    [showReferencedSources, contentString, citationDocuments],
  );

  // The run_id for feedback comes from the `done` SSE event payload,
  // stored on lastDonePayload by Stream.tsx
  const lastDonePayload = thread.lastDonePayload as Record<
    string,
    unknown
  > | null;
  const runId =
    isLastMessage && !isLoading && lastDonePayload
      ? ((lastDonePayload.run_id as string | null) ?? null)
      : null;

  const customComponents = thread.values.ui?.filter(
    (ui) => ui.metadata?.message_id === message?.id,
  );
  const interruptVisible =
    !!threadInterrupt && (isLastMessage || hasNoAIOrToolMessages);

  // Tool calls and their results are steps in the turn's chain (hosted on the
  // turn's last AI message), so they never render as messages of their own.
  // Keep one only if something else would render here.
  if (isToolResult && !interruptVisible) {
    return null;
  }
  // An AI message that calls a tool is a step too, whatever text it carries:
  // Claude often writes a line beside the call ("Next, correlate with ADF."),
  // which is not the answer. Once the message no longer hosts the chain (the
  // live turn's last AI message, or a settled turn's answer), it renders nothing.
  if (
    !isToolResult &&
    (hasToolCalls || hasAnthropicToolCalls) &&
    !debug &&
    !interruptVisible &&
    !customComponents?.length &&
    !showLiveThought &&
    !historicalSteps
  ) {
    return null;
  }

  const hasAnswer = contentString.length > 0;
  // While the turn runs, the answer is not shown: the chain's running
  // "Generating response…" step and its clock stand for it. It appears below
  // the chain once, when the turn settles (a long answer as its summary), so
  // the answer slot never shows text that is later replaced.
  const answerInChain =
    showLiveThought && hasAnswer && !hasToolCalls && !hasAnthropicToolCalls;
  // A long answer's summary does show while it is written, where it stays when
  // the turn settles, under the chain's running "Summarizing response…" step.
  const summaryWriting = answerInChain && summarizing && !!liveLinkedSummary;

  return (
    <div
      className={cn(
        "group relative flex w-full min-w-0 flex-col gap-3",
        TURN_GUTTER,
        animateIn && "message-animate",
      )}
    >
      {isToolResult ? (
        <Interrupt
          interrupt={threadInterrupt}
          isLastMessage={isLastMessage}
          hasNoAIOrToolMessages={hasNoAIOrToolMessages}
        />
      ) : (
        <>
          {showLiveThought ? (
            <ThoughtChain
              steps={liveSteps}
              live
              answerStarted={hasAnswer}
              // The answer is not shown while it is written: the running
              // "Generating response…" step and its clock stand for it, and
              // the chain stays open until the turn settles.
              writing={answerInChain}
              showDetail={!hideToolCalls}
            />
          ) : historicalSteps ? (
            <ThoughtChain
              steps={historicalSteps}
              answerStarted={hasAnswer}
              showDetail={!hideToolCalls}
            />
          ) : null}

          {hasAnswer && (!answerInChain || summaryWriting) && (
            // The U closes the chain where the answer begins, and pulses
            // beside text written with a tool call while the turn runs.
            <div
              className={cn("relative min-w-0", showLiveThought && "step-in")}
            >
              <span className="sr-only">{APP_NAME}:</span>
              <AgentMark
                // Still beside a summary being written: the running step's
                // bead above is the one live mark.
                responding={showLiveThought && !summaryWriting}
                className="absolute -top-0.5 -left-10"
              />
              {/* Render markdown live as tokens stream in, instead of showing
                  plain text and only formatting once the stream completes.
                  A long answer shows its summary here, as it is written. */}
              <MarkdownText>
                {(summaryWriting ? liveLinkedSummary : null) ??
                  linkedSummary ??
                  deferredContent}
              </MarkdownText>
              {/* With no chain to carry it, the summarizing line goes here. */}
              {summarizing && !showLiveThought && (
                <PendingLine label={ACTIVITY_LABELS.summarizing} />
              )}
            </div>
          )}

          {/* Toolbar row: branch switcher, View details (when the answer has a
              summary or an overview), thumbs, copy, regenerate, above the credit strap. Only
              under an answer, or under a finished turn that ended without one
              (so it can still be regenerated). */}
          {/* Held back while this turn streams, like the credit strap, so
              it never rides down under new tokens. */}
          {!(isLoading && isLastMessage) &&
            (hasAnswer || !!historicalSteps) && (
              <div className="-ml-1.5 flex flex-wrap items-center gap-1">
                <BranchSwitcher
                  branch={meta?.branch}
                  branchOptions={meta?.branchOptions}
                  onSelect={(branch) => thread.setBranch(branch)}
                  isLoading={isLoading}
                />
                {hasDetails && (
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-expanded={detailsOpen}
                    onClick={() => setDetailsOpen((open) => !open)}
                  >
                    <PanelRightOpen aria-hidden="true" />
                    View details
                  </Button>
                )}
                {/* Feedback thumbs sit left of copy/refresh */}
                <MessageFeedback runId={runId} />
                <CommandBar
                  content={contentString}
                  isLoading={isLoading}
                  isAiMessage={true}
                  handleRegenerate={() => handleRegenerate(message?.id)}
                />
              </div>
            )}

          {/* Cumulative "Referenced Sources" (append-only, collapsed by
              default), shown only when THIS answer actually cites into the list
              — its text carries at least one inline [n] marker resolving to a
              referenced document (see showReferencedSources). An answer with no
              inline citation (a follow-up reformat that ran no search, or a
              plain reply) no longer drags the running list forward. */}
          {/* The credit closes a finished answer: held back while this turn
              is still streaming, so it never rides down under new tokens. */}
          {showReferencedSources &&
            citationDocuments &&
            !(isLoading && isLastMessage) && (
              <DocumentsAnalyzed
                documents={citationDocuments}
                cited={cited}
              />
            )}

          {debug && <DebugSection debug={debug} />}

          {message && (
            <CustomComponent
              message={message}
              thread={thread}
            />
          )}

          <Interrupt
            interrupt={threadInterrupt}
            isLastMessage={isLastMessage}
            hasNoAIOrToolMessages={hasNoAIOrToolMessages}
          />

          {hasDetails && (
            <FullResponse title={showOverview ? "Details" : "Full response"}>
              {showOverview && (
                <>
                  <div className="border-border mb-6 border-b pb-6">
                    {overview?.status === "ready" ? (
                      <TurnOverview
                        key={openings}
                        overview={overview.overview}
                      />
                    ) : (
                      <PendingLine label={ACTIVITY_LABELS.overview} />
                    )}
                  </div>
                  <h2 className="mb-3 text-base leading-6 font-semibold">
                    Full response
                  </h2>
                </>
              )}
              <MarkdownText interactiveTables>{fullLinked}</MarkdownText>
            </FullResponse>
          )}
        </>
      )}
    </div>
  );
}

// The turn's chain of thought, hosted on its last AI message. Live, its open
// state is shared through the stream context (null = automatic) so it survives
// the host changing as each tool call lands; settled, each answer owns its own.
function ThoughtChain({
  steps,
  live = false,
  answerStarted,
  writing = false,
  answer,
  showDetail,
}: {
  steps: ThinkingStep[];
  live?: boolean;
  answerStarted: boolean;
  // The answer is being written, unseen until the turn settles.
  writing?: boolean;
  // Shown under the last step while live.
  answer?: ReactNode;
  showDetail: boolean;
}) {
  const thread = useStreamContext();
  const [localExpanded, setLocalExpanded] = useState(false);
  const liveOpen = thread.liveThoughtExpanded ?? !answerStarted;

  // While live, track how the chain settles: the user's choice, else folded
  // once there is an answer. The same instance flips to `live={false}` when the
  // turn settles, and an answer written inside the chain then shows below it.
  useEffect(() => {
    if (live) setLocalExpanded(liveOpen);
  }, [live, liveOpen]);

  return (
    <TurnChain
      steps={steps}
      live={live}
      // An answer still being written keeps the chain open and working.
      answerStarted={answerStarted && !answer && !writing}
      answer={answer}
      expanded={live ? thread.liveThoughtExpanded : localExpanded}
      onToggle={() =>
        live
          ? thread.setLiveThoughtExpanded(!liveOpen)
          : setLocalExpanded((v) => !v)
      }
      showDetail={showDetail}
    />
  );
}

// Shown from submit until the turn's first AI message arrives: the same live
// chain, in the same place, so the hand-off doesn't move anything.
const STARTING_STEP: ThinkingStep = {
  // Same key as the turn's first derived "Thinking" step, so it doesn't rise
  // in a second time when the real steps replace this one.
  key: "think:0",
  label: ACTIVITY_LABELS.gettingStarted,
  startedAt: 0,
};

export function AssistantMessageLoading() {
  const thread = useStreamContext();
  const { hideToolCalls } = useClientConfig();
  const steps = thread.thinkingSteps.length
    ? thread.thinkingSteps
    : [STARTING_STEP];

  return (
    <div className={cn("message-animate", TURN_GUTTER)}>
      <TurnChain
        steps={steps}
        live
        answerStarted={false}
        expanded={thread.liveThoughtExpanded}
        showDetail={!hideToolCalls}
      />
    </div>
  );
}
