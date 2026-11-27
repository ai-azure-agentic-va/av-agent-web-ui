import { useEffect, useState } from "react";
import { APP_NAME } from "@/lib/app-config";

// A complex turn's overview, drawn by the backend in the background once the
// turn's answer is in (langraph-agent-orchestration, TurnOverviewMiddleware) and
// read from GET /overviews/{thread}/{message}. The answer carries
// `additional_kwargs.overview === true` when one was started.

// A system map: the things the turn worked through, in order, each with its
// system, who handled it and what was found about it.
export type OverviewNode = {
  label: string;
  type: string;
  // The system it lives in (Data Factory, Databricks…) and where (the factory,
  // workspace or instance); empty in overviews drawn before the system map.
  system: string;
  place: string;
  agent: string;
  // One short fact: a time window, a count, a state.
  note: string;
  detail: string;
  url: string;
  failed: boolean;
};

export type TurnOverview = { nodes: OverviewNode[] };

export type OverviewState =
  | { status: "pending" }
  | { status: "ready"; overview: TurnOverview }
  // None was made, it failed, or it is not this person's.
  | { status: "none" };

// The backend's call times out at 40s; past this the panel stops waiting.
export const OVERVIEW_WAIT_MS = 45_000;
const POLL_MS = 2_000;

const AGENT_NAMES: Record<string, string> = {
  "adf-agent": "ADF agent",
  "servicenow-ticket-agent": "ServiceNow agent",
  "databricks-agent": "Databricks agent",
  "adls-agent": "ADLS agent",
};

/** The name a flow step's agent goes by on screen. */
export function agentName(id: string): string {
  if (id === "orchestrator") return APP_NAME;
  if (AGENT_NAMES[id]) return AGENT_NAMES[id];
  const words = id.replace(/[-_]+/g, " ").trim();
  return words ? words[0].toUpperCase() + words.slice(1) : id;
}

/** Only an http(s) link is ever rendered. */
export function safeUrl(url: unknown): string | null {
  return typeof url === "string" && /^https?:\/\//i.test(url.trim())
    ? url.trim()
    : null;
}

const str = (value: unknown) => (typeof value === "string" ? value : "");

/** The route's body as an overview, or null when it holds no diagram. */
export function readOverview(body: unknown): TurnOverview | null {
  if (!body || typeof body !== "object") return null;
  const raw = body as Record<string, unknown>;
  const nodes = (Array.isArray(raw.nodes) ? raw.nodes : [])
    .filter(
      (node): node is Record<string, unknown> =>
        !!node && typeof node === "object",
    )
    .map((node) => ({
      label: str(node.label),
      type: str(node.type),
      system: str(node.system),
      place: str(node.place),
      agent: str(node.agent),
      note: str(node.note),
      detail: str(node.detail),
      url: str(node.url),
      failed: node.failed === true,
    }))
    .filter((node) => node.label.trim());
  // A diagram needs two things to connect.
  return nodes.length >= 2 ? { nodes } : null;
}

// Settled answers, so reopening the panel does not fetch again.
const settled = new Map<string, OverviewState>();

/** For tests: forget the settled answers. */
export function forgetOverviews() {
  settled.clear();
}

/**
 * The overview of one answer, fetched while `enabled` (the panel is open), every
 * 2s while it is still being drawn, for up to OVERVIEW_WAIT_MS. Null until the
 * first answer.
 */
export function useTurnOverview(
  threadId: string | null | undefined,
  messageId: string | null | undefined,
  enabled: boolean,
): OverviewState | null {
  const key = threadId && messageId ? `${threadId}/${messageId}` : null;
  const [state, setState] = useState<{
    key: string | null;
    value: OverviewState | null;
  }>({ key: null, value: null });

  // Settled before: no fetch, straight from the map.
  const known = key ? settled.get(key) : undefined;

  useEffect(() => {
    if (!enabled || !key || settled.has(key)) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const started = Date.now();
    const url = `/api/overviews/${key.split("/").map(encodeURIComponent).join("/")}`;

    const poll = async () => {
      let next: OverviewState = { status: "pending" };
      try {
        const res = await fetch(url, { cache: "no-store" });
        if (res.ok) {
          const body = (await res.json()) as {
            status?: string;
            overview?: unknown;
          };
          const overview =
            body.status === "ready" ? readOverview(body.overview) : null;
          if (overview) next = { status: "ready", overview };
          else if (body.status !== "pending") next = { status: "none" };
        } else if (res.status === 404) {
          next = { status: "none" };
        }
        // Any other status is a passing error: ask again.
      } catch {
        // Offline for a moment: ask again.
      }
      if (stopped) return;
      if (next.status !== "pending") settled.set(key, next);
      else if (Date.now() - started >= OVERVIEW_WAIT_MS) {
        // Not settled: a later open asks again.
        next = { status: "none" };
      } else {
        timer = setTimeout(poll, POLL_MS);
      }
      setState({ key, value: next });
    };
    void poll();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [enabled, key]);

  return known ?? (state.key === key ? state.value : null);
}
