import {
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { X } from "lucide-react";
import { LINK_CLASS } from "@/components/thread/markdown-text";
import {
  agentName,
  safeUrl,
  type OverviewNode,
  type TurnOverview as Overview,
} from "@/lib/turn-overview";
import { cn } from "@/lib/utils";

// A complex turn's overview, at the top of View details: a system map. Each
// system the turn went through (Data Factory, Databricks, ServiceNow…) is a
// region with its place and the agent that handled it; the things found in it
// stack inside, joined by wires, and a dashed wire crosses to the next system.
// The error sits at the foot of the region where it happened. It draws itself
// each time it mounts, and the panel mounts it afresh on every opening (see
// .map-* in globals.css).

// The system an agent works in, for overviews drawn before stops named theirs.
const SYSTEM_OF_AGENT: Record<string, string> = {
  "adf-agent": "Data Factory",
  "databricks-agent": "Databricks",
  "servicenow-ticket-agent": "ServiceNow",
  "adls-agent": "Data Lake",
  orchestrator: "Knowledge base",
};

// Regions side by side when they fit, else one under the other.
const COLUMNS: Record<number, string> = {
  2: "@[32rem]:grid-cols-2",
  3: "@[48rem]:grid-cols-3",
};

// A run id is no name: shown as its first eight characters, whole on hover.
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const shortName = (label: string) =>
  GUID.test(label) ? `${label.slice(0, 8)}…` : label;

type Region = {
  system: string;
  place: string;
  agent: string;
  start: number;
  nodes: OverviewNode[];
};

function regionsOf(nodes: OverviewNode[]): Region[] {
  const regions: Region[] = [];
  nodes.forEach((node, index) => {
    const system = node.system || SYSTEM_OF_AGENT[node.agent] || "";
    const last = regions[regions.length - 1];
    if (last && last.system.toLowerCase() === system.toLowerCase()) {
      last.nodes.push(node);
      last.place ||= node.place;
      last.agent ||= node.agent;
    } else {
      regions.push({
        system,
        place: node.place,
        agent: node.agent,
        start: index,
        nodes: [node],
      });
    }
  });
  return regions;
}

function Name({ node }: { node: OverviewNode }) {
  const href = safeUrl(node.url);
  const classes = cn(
    "block truncate text-sm leading-5 font-semibold",
    node.failed && "text-destructive-ink",
  );
  const shown = shortName(node.label);
  return href ? (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      title={node.label}
      className={cn(LINK_CLASS, classes, "font-semibold")}
    >
      {shown}
    </a>
  ) : (
    <span
      title={node.label}
      className={classes}
    >
      {shown}
    </span>
  );
}

// A stop's mark: a black dot, or a ring with a cross where it broke.
function Mark({ failed }: { failed: boolean }) {
  return failed ? (
    <span className="border-destructive-ink text-destructive-ink flex size-5 shrink-0 items-center justify-center rounded-full border-[1.5px]">
      <X
        aria-hidden="true"
        className="size-3"
        strokeWidth={2.5}
      />
      <span className="sr-only">Failed:</span>
    </span>
  ) : (
    <span className="flex size-5 shrink-0 items-center justify-center">
      <span
        aria-hidden="true"
        className="bg-foreground size-2 rounded-full"
      />
    </span>
  );
}

type Wire = { d: string; cross: boolean };

// Where an element sits inside the map, from layout offsets: the stops rise in
// with a transform, which offsets ignore and bounding boxes do not.
function placeIn(el: HTMLElement, root: HTMLElement) {
  let x = 0;
  let y = 0;
  let at: HTMLElement | null = el;
  while (at && at !== root) {
    x += at.offsetLeft;
    y += at.offsetTop;
    at = at.offsetParent as HTMLElement | null;
  }
  return { x, y, w: el.offsetWidth, h: el.offsetHeight };
}

// The wires between consecutive stops: straight down inside a system; across
// to a system beside it, or down from the foot of its frame into the system
// below it, as a dashed elbow.
function wiresIn(root: HTMLElement): Wire[] {
  const stops = [...root.querySelectorAll<HTMLElement>("[data-stop]")].map(
    (el) => {
      const region = el.closest("section") as HTMLElement;
      return {
        ...placeIn(el, root),
        region: el.dataset.region,
        // Where its system's frame ends: a wire down to the next system leaves
        // from there, below the error, not through it.
        floor: region ? placeIn(region, root) : null,
      };
    },
  );
  const wires: Wire[] = [];
  for (let i = 0; i < stops.length - 1; i += 1) {
    const a = stops[i];
    const b = stops[i + 1];
    const cross = a.region !== b.region;
    const ax = a.x + a.w / 2;
    const bx = b.x + b.w / 2;
    if (!cross) {
      wires.push({ d: `M${ax} ${a.y + a.h} V${b.y}`, cross });
    } else if (b.x >= a.x + a.w) {
      const mid = (a.x + a.w + b.x) / 2;
      wires.push({
        d: `M${a.x + a.w} ${a.y + a.h / 2} H${mid} V${b.y + b.h / 2} H${b.x}`,
        cross,
      });
    } else {
      const from = a.floor ? a.floor.y + a.floor.h : a.y + a.h;
      const mid = (from + b.y) / 2;
      wires.push({
        d: `M${ax} ${from} V${mid} H${bx} V${b.y}`,
        cross,
      });
    }
  }
  return wires;
}

export function TurnOverview({ overview }: { overview: Overview }) {
  const regions = regionsOf(overview.nodes);
  const total = overview.nodes.length;
  const map = useRef<HTMLDivElement>(null);
  const [wires, setWires] = useState<Wire[]>([]);

  useLayoutEffect(() => {
    const root = map.current;
    if (!root) return;
    const draw = () => setWires(wiresIn(root));
    draw();
    // Again when the panel resizes, and once the type has loaded.
    const watch =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(draw);
    watch?.observe(root);
    void document.fonts?.ready?.then(draw);
    return () => watch?.disconnect();
  }, [overview]);

  return (
    <figure
      aria-label="Where the turn went"
      className="@container"
      style={{ "--n": total } as CSSProperties}
    >
      <div
        ref={map}
        className={cn(
          "relative grid grid-cols-1 items-start gap-x-10 gap-y-8",
          COLUMNS[regions.length],
        )}
      >
        <svg
          aria-hidden="true"
          className="text-foreground pointer-events-none absolute inset-0 size-full overflow-visible"
        >
          {wires.map((wire, index) => (
            <path
              // Kept across redraws, so a resize moves a wire instead of
              // drawing it again from nothing.
              key={index}
              d={wire.d}
              pathLength={wire.cross ? undefined : 1}
              fill="none"
              stroke="currentColor"
              strokeWidth={1.25}
              strokeDasharray={wire.cross ? "5 4" : undefined}
              className={wire.cross ? "map-wire-cross" : "map-wire"}
              style={{ "--i": index } as CSSProperties}
            />
          ))}
        </svg>
        {regions.map((region, r) => {
          const broken = region.nodes.filter(
            (node) => node.failed && node.detail,
          );
          return (
            <section
              key={r}
              aria-label={region.system || undefined}
              className="map-region corner-step border-foreground relative border px-3.5 pt-3 pb-3.5"
            >
              <header className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate text-sm leading-5 font-semibold">
                    {region.system}
                  </p>
                  {region.place && (
                    <p className="text-muted-foreground truncate text-xs leading-4">
                      {region.place}
                    </p>
                  )}
                </div>
                {region.agent && (
                  <span className="text-muted-foreground shrink-0 text-xs leading-5">
                    {agentName(region.agent)}
                  </span>
                )}
              </header>
              <ol className="mt-4 flex flex-col gap-7">
                {region.nodes.map((node, k) => {
                  const index = region.start + k;
                  const kind = [node.type, node.note]
                    .filter(Boolean)
                    .join(" · ");
                  return (
                    <li
                      key={k}
                      data-stop={index}
                      data-region={r}
                      className={cn(
                        "map-stop corner-step bg-background relative flex items-center gap-2.5 border px-3 py-2",
                        node.failed
                          ? "map-fail border-destructive-ink"
                          : "border-border",
                      )}
                      style={{ "--i": index } as CSSProperties}
                    >
                      <Mark failed={node.failed} />
                      <span className="min-w-0 flex-1">
                        <Name node={node} />
                        {kind && (
                          <span
                            className={cn(
                              "block truncate text-xs leading-4",
                              node.failed
                                ? "text-destructive-ink"
                                : "text-muted-foreground",
                            )}
                          >
                            {kind}
                          </span>
                        )}
                      </span>
                    </li>
                  );
                })}
              </ol>
              {broken.map((node, k) => (
                <div
                  key={k}
                  className="map-callout border-destructive-ink bg-destructive-tint mt-4 rounded-[2px] border px-3 py-2.5"
                >
                  <p className="text-destructive-ink text-[13px] leading-5 font-semibold">
                    {shortName(node.label)} failed
                  </p>
                  <p className="text-destructive-ink mt-0.5 font-mono text-xs leading-5 break-words">
                    {node.detail}
                  </p>
                </div>
              ))}
            </section>
          );
        })}
      </div>
    </figure>
  );
}
