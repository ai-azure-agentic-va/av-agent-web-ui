// Single source of truth for every user-facing agent-activity / status string.
// Change any wording here and it updates everywhere (the live activity
// indicator and the persisted "Thought for Ns" trace). Nothing else in the app
// should hardcode these strings.
//
// Activities are derived from the message stream and labelled here:
//   • `subagents` — `task` tool calls, keyed by `subagent_type` (e.g. ServiceNow).
//   • `tools`     — any other tool call, keyed by tool name (else humanized).

export const ACTIVITY_LABELS = {
  // Generic fallbacks shown before / when the agent hasn't reported a phase.
  gettingStarted: "Thinking…",
  working: "Working on your request…",
  // Label for the reasoning gaps between activities (so the per-activity
  // breakdown tiles the whole turn and sums to the total).
  thinking: "Thinking",

  // Shown while the agent is producing the answer text.
  generating: {
    running: "Generating response…",
    done: "Generated response",
  },
  // The running step's label while the backend writes a long response's summary.
  summarizing: "Summarizing response…",
  // View details, while the backend still draws the turn's overview.
  overview: "Preparing overview…",

  // Trace disclosure header, rendered as `${thoughtPrefix} ${n}${thoughtSuffix}`.
  thoughtPrefix: "Thought for",
  thoughtSuffix: "s",
  // Header used when no durations are available (e.g. a turn with no activities).
  thoughtProcess: "Thought process",
  // Header for a turn that ended before every step finished (stopped or cut off).
  stoppedPrefix: "Stopped after",
  // A step that never finished because the run ended.
  stopped: "Stopped",
  // Step count in the chain header, e.g. "4 steps".
  stepNoun: { one: "step", many: "steps" },

  // Subagent-delegation phases, keyed by the `task` tool call's `subagent_type`.
  subagents: {
    "servicenow-ticket-agent": {
      running: "Searching ServiceNow tickets…",
      done: "Searched ServiceNow tickets",
    },
  } as Record<string, { running: string; done: string }>,

  // Named labels for specific (non-subagent) tools, keyed by the exact tool name
  // the backend uses. Any tool not listed here falls back to a humanized
  // "Using <Tool Name>…" label so every tool the agent calls is still surfaced.
  //
  // Convention for all labels: running = present-continuous + "…"; done = past
  // tense; sentence case with proper acronyms (AI, KB, …).
  tools: {
    // The AI search tool IS the knowledge-base search.
    ai_search_tool: {
      running: "Searching knowledge base…",
      done: "Searched knowledge base",
    },
    read_file: {
      running: "Reading document…",
      done: "Read document",
    },
    ls: {
      running: "Listing files…",
      done: "Listed files",
    },
    glob: {
      running: "Finding files…",
      done: "Found files",
    },
    grep: {
      running: "Searching files…",
      done: "Searched files",
    },
  } as Record<string, { running: string; done: string }>,

  // The file tools on the agents' shared context, the /context/ folder (the only
  // place they write): keyed by what the call does there.
  context: {
    write: { running: "Saving to context…", done: "Saved to context" },
    read: { running: "Reading context…", done: "Read context" },
    list: { running: "Checking context…", done: "Checked context" },
    search: { running: "Searching context…", done: "Searched context" },
  },
} as const;

// The agents' shared context: a folder the backend's file tools write to, and
// only there.
const CONTEXT_FOLDER = "/context";

const CONTEXT_TOOLS: Record<string, keyof typeof ACTIVITY_LABELS.context> = {
  write_file: "write",
  edit_file: "write",
  read_file: "read",
  ls: "list",
  glob: "list",
  grep: "search",
};

// The context label for a file tool call on /context/, else null. Writes go
// nowhere else, so every write is one; a read, listing or search is one when its
// path is in the folder.
function contextActivity(
  name: string,
  args: Record<string, unknown> | undefined,
): { running: string; done: string } | null {
  const kind = CONTEXT_TOOLS[name];
  if (!kind) return null;
  if (kind === "write") return ACTIVITY_LABELS.context.write;
  const path = args?.file_path ?? args?.path;
  const inContext =
    typeof path === "string" &&
    (path === CONTEXT_FOLDER || path.startsWith(`${CONTEXT_FOLDER}/`));
  return inContext ? ACTIVITY_LABELS.context[kind] : null;
}

// Common acronyms that should stay fully uppercased in humanized labels.
const ACRONYMS: Record<string, string> = {
  ai: "AI",
  api: "API",
  kb: "KB",
  id: "ID",
  url: "URL",
  sql: "SQL",
  ui: "UI",
  faq: "FAQ",
  pdf: "PDF",
  crm: "CRM",
};

// Turn a raw tool / subagent identifier into a readable phrase, e.g.
// "servicenow-ticket-agent" → "ServiceNow Ticket Agent", "ai_search_tool" →
// "AI Search Tool", "get_incident" → "Get Incident".
function humanize(name: string): string {
  return name
    .replace(/[-_]+/g, " ")
    .split(" ")
    .filter(Boolean)
    .map((word) => {
      const lower = word.toLowerCase();
      if (ACRONYMS[lower]) return ACRONYMS[lower];
      if (lower === "servicenow") return "ServiceNow";
      return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    })
    .join(" ");
}

// Resolve the activity labels for ANY tool call so every tool the agent invokes
// is shown to the user:
//   • `task` calls → the mapped subagent label, else a generic "Delegating to X".
//   • file tools on the shared context (/context/) → the context labels.
//   • other tools  → the mapped tool label, else a generic "Using X".
// Returns null only when the tool call has no name.
export function resolveToolActivity(
  toolCall:
    { name?: string; args?: Record<string, unknown> } | null | undefined,
): { running: string; done: string } | null {
  const name = toolCall?.name;
  if (!name) return null;

  if (name === "task") {
    const subagent = toolCall?.args?.subagent_type;
    if (typeof subagent === "string") {
      return (
        ACTIVITY_LABELS.subagents[subagent] ?? {
          running: `Delegating to ${humanize(subagent)}…`,
          done: `Finished ${humanize(subagent)}`,
        }
      );
    }
    return {
      running: "Delegating to a subagent…",
      done: "Delegation complete",
    };
  }

  return (
    contextActivity(name, toolCall?.args) ??
    ACTIVITY_LABELS.tools[name] ?? {
      running: `Using ${humanize(name)}…`,
      done: `Used ${humanize(name)}`,
    }
  );
}
