import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { XIcon } from "lucide-react";
import { Button } from "../ui/button";
import { ArtifactContent, ArtifactTitle, useArtifactOpen } from "./artifact";
import { cn } from "@/lib/utils";

// The panel "View details" opens beside the chat. It slides in at its own
// width, so what is inside never reflows while it moves; the chat beside it
// gives way. On large screens its left edge drags to resize it (arrow keys
// too; a double-click puts it back), and the width is kept on this device.
// Below 1024px it takes the full width.

const MIN_WIDTH = 360;
// The chat keeps at least this much beside a wide panel.
const CHAT_MIN_WIDTH = 440;
const DEFAULT_SHARE = 0.4;
const KEY_STEP = 16;
const KEY_STEP_LARGE = 64;
const STORAGE_KEY = "ivy:details-panel-width";

function storedWidth(): number | null {
  if (typeof window === "undefined") return null;
  try {
    const value = Number(window.localStorage.getItem(STORAGE_KEY));
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

function remember(width: number | null) {
  try {
    if (width == null) window.localStorage.removeItem(STORAGE_KEY);
    else window.localStorage.setItem(STORAGE_KEY, String(width));
  } catch {
    // Private mode or storage full: the width just isn't kept.
  }
}

export function SidePanel({ wide }: { wide: boolean | undefined }) {
  const [open, close, openId] = useArtifactOpen();
  const id = useId();
  const panel = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; width: number; last: number } | null>(null);
  const [room, setRoom] = useState(0);
  const [chosen, setChosen] = useState<number | null>(storedWidth);
  const [resizing, setResizing] = useState(false);

  // The width the chat and panel share.
  useEffect(() => {
    const parent = panel.current?.parentElement;
    if (!parent || typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(([entry]) =>
      setRoom(entry.contentRect.width),
    );
    watch.observe(parent);
    return () => watch.disconnect();
  }, []);

  // Each opening starts at the top, where the overview draws itself again.
  useEffect(() => {
    if (open && scroller.current) scroller.current.scrollTop = 0;
  }, [open, openId]);

  const sideBySide = wide !== false;
  const max = Math.max(MIN_WIDTH, room - CHAT_MIN_WIDTH);
  const clamp = (value: number) =>
    Math.round(Math.min(max, Math.max(MIN_WIDTH, value)));
  const width = sideBySide ? clamp(chosen ?? room * DEFAULT_SHARE) : room;
  const measured = room > 0;

  const resizeTo = (value: number) => {
    const next = clamp(value);
    setChosen(next);
    remember(next);
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, width, last: width };
    setResizing(true);
  };

  // Every way a drag can end comes here, and only the first one counts.
  const endDrag = useCallback(() => {
    const start = drag.current;
    if (!start) return;
    drag.current = null;
    setResizing(false);
    remember(start.last);
  }, []);

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const start = drag.current;
    if (!start) return;
    // No button held: it was let go where no release reached us.
    if (event.buttons === 0) return endDrag();
    // The edge is on the panel's left: dragging left widens it.
    start.last = clamp(start.width + start.x - event.clientX);
    setChosen(start.last);
  };

  // The edge only hears the release while it holds the pointer, and the
  // browser can take the pointer back without one: switching tab or window,
  // a context menu. So a release anywhere, the window losing focus or the
  // page being hidden ends the drag too; otherwise the page stays covered,
  // showing the resize cursor and taking no clicks.
  useEffect(() => {
    if (!resizing) return;
    const ended = () => endDrag();
    const hidden = () => document.hidden && endDrag();
    window.addEventListener("pointerup", ended);
    window.addEventListener("pointercancel", ended);
    window.addEventListener("blur", ended);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("pointerup", ended);
      window.removeEventListener("pointercancel", ended);
      window.removeEventListener("blur", ended);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [resizing, endDrag]);

  // The edge goes when the panel closes or the screen narrows; so does a drag.
  const edgeShown = sideBySide && open;
  useEffect(() => {
    if (!edgeShown) endDrag();
  }, [edgeShown, endDrag]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? KEY_STEP_LARGE : KEY_STEP;
    const moves: Record<string, number> = {
      ArrowLeft: width + step,
      ArrowRight: width - step,
      Home: MIN_WIDTH,
      End: max,
    };
    if (!(event.key in moves)) return;
    event.preventDefault();
    resizeTo(moves[event.key]);
  };

  return (
    <div
      ref={panel}
      id={id}
      className={cn(
        "bg-card relative shrink-0 overflow-hidden",
        // In with a settle; out a little quicker, gathering speed as it
        // leaves; never while the edge is dragged.
        resizing
          ? "transition-none"
          : open
            ? "transition-[width] duration-300 ease-[cubic-bezier(0.16,1,0.3,1)]"
            : "transition-[width] duration-[220ms] ease-[cubic-bezier(0.3,0,0.8,0.15)]",
        "motion-reduce:transition-none",
      )}
      style={{ width: open && measured ? width : 0 }}
      inert={!open}
    >
      <div
        className="border-border absolute inset-y-0 left-0 flex flex-col border-l"
        style={measured ? { width } : { width: "100%" }}
      >
        {edgeShown && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize the details panel"
            aria-controls={id}
            aria-valuemin={MIN_WIDTH}
            aria-valuemax={max}
            aria-valuenow={width}
            tabIndex={0}
            title="Drag to resize, double-click to reset"
            className="group/edge absolute inset-y-0 left-0 z-20 w-2 cursor-col-resize touch-none outline-none"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            onLostPointerCapture={endDrag}
            onKeyDown={onKeyDown}
            onDoubleClick={() => {
              setChosen(null);
              remember(null);
            }}
          >
            <span
              aria-hidden="true"
              className={cn(
                "absolute inset-y-0 -left-px w-0.5 transition-colors duration-150",
                resizing
                  ? "bg-foreground"
                  : "group-hover/edge:bg-foreground group-focus-visible/edge:bg-signal bg-transparent",
              )}
            />
          </div>
        )}
        <div className="border-border flex items-center justify-between border-b px-4 py-3">
          <ArtifactTitle className="truncate text-sm font-medium" />
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8"
            aria-label="Close panel"
            title="Close panel"
            onClick={close}
          >
            <XIcon className="h-4 w-4" />
          </Button>
        </div>
        <div
          ref={scroller}
          className="relative flex-grow overflow-y-auto"
        >
          <ArtifactContent className="px-4 py-3" />
        </div>
      </div>
      {/* Keeps the resize cursor, and stops text selecting, while dragging.
          If the edge never got hold of the pointer, the drag goes on from
          here while a button is held, and any click ends it. */}
      {resizing && (
        <div
          className="fixed inset-0 z-50 cursor-col-resize"
          onPointerMove={onPointerMove}
          onPointerDown={endDrag}
          onPointerUp={endDrag}
        />
      )}
    </div>
  );
}
