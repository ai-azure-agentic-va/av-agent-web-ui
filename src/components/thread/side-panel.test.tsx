import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ArtifactProvider, useArtifact } from "./artifact";
import { SidePanel } from "./side-panel";

const ROOM = 1500;

// jsdom lays nothing out: the panel's room is reported as ROOM.
class FixedRoom {
  constructor(private readonly report: ResizeObserverCallback) {}
  observe() {
    this.report(
      [{ contentRect: { width: ROOM } } as ResizeObserverEntry],
      this as unknown as ResizeObserver,
    );
  }
  disconnect() {}
  unobserve() {}
}

function Opener() {
  const [Content, { setOpen }] = useArtifact();
  return (
    <>
      <button onClick={() => setOpen((open) => !open)}>Toggle</button>
      <Content title="Details">
        <p>Full answer</p>
      </Content>
    </>
  );
}

function setUp(wide: boolean) {
  render(
    <ArtifactProvider>
      <div>
        <Opener />
        <SidePanel wide={wide} />
      </div>
    </ArtifactProvider>,
  );
  const panel = () =>
    screen.getByText("Full answer").closest("[inert], [id]") as HTMLElement;
  return { panel };
}

// What covers the page while the edge is dragged.
const cover = () =>
  document.querySelector<HTMLElement>(".fixed.inset-0.cursor-col-resize");

const toggle = () =>
  act(() => fireEvent.click(screen.getByRole("button", { name: "Toggle" })));

describe("the details panel", () => {
  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", FixedRoom);
    window.localStorage.clear();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("opens at 40% of the room and resizes from its edge", () => {
    const { panel } = setUp(true);
    toggle();
    expect(panel().style.width).toBe("600px");

    const edge = screen.getByRole("separator", {
      name: "Resize the details panel",
    });
    expect(edge.getAttribute("aria-valuenow")).toBe("600");

    fireEvent.keyDown(edge, { key: "ArrowLeft" });
    expect(panel().style.width).toBe("616px");
    expect(window.localStorage.getItem("ivy:details-panel-width")).toBe("616");

    fireEvent.keyDown(edge, { key: "ArrowRight", shiftKey: true });
    expect(panel().style.width).toBe("552px");

    // The chat keeps 440px; the panel never goes under 360px.
    fireEvent.keyDown(edge, { key: "End" });
    expect(panel().style.width).toBe(`${ROOM - 440}px`);
    fireEvent.keyDown(edge, { key: "Home" });
    expect(panel().style.width).toBe("360px");

    // A double-click puts it back and forgets the chosen width.
    fireEvent.doubleClick(edge);
    expect(panel().style.width).toBe("600px");
    expect(window.localStorage.getItem("ivy:details-panel-width")).toBeNull();
  });

  it("follows a drag of its edge, and keeps the width for next time", () => {
    const { panel } = setUp(true);
    toggle();
    const edge = screen.getByRole("separator");
    edge.setPointerCapture = () => {};

    fireEvent.pointerDown(edge, { button: 0, clientX: 900, pointerId: 1 });
    fireEvent.pointerMove(edge, { clientX: 800, pointerId: 1, buttons: 1 });
    expect(panel().style.width).toBe("700px");
    expect(cover()).not.toBeNull();
    fireEvent.pointerUp(edge, { pointerId: 1 });
    expect(window.localStorage.getItem("ivy:details-panel-width")).toBe("700");
    expect(cover()).toBeNull();
  });

  // The page is covered while the edge is dragged. However the drag ends, the
  // cover goes, so the page never stays stuck showing the resize cursor.
  it.each([
    [
      "the edge loses the pointer with no release",
      (edge: HTMLElement) =>
        fireEvent.lostPointerCapture(edge, { pointerId: 1 }),
    ],
    [
      "the button is let go somewhere else",
      () => fireEvent.pointerUp(document.body, { pointerId: 1 }),
    ],
    [
      "the pointer moves with no button held",
      () => fireEvent.pointerMove(cover()!, { clientX: 700, buttons: 0 }),
    ],
    ["the window loses focus", () => fireEvent.blur(window)],
    [
      "the page is hidden",
      () => {
        Object.defineProperty(document, "hidden", {
          configurable: true,
          get: () => true,
        });
        fireEvent(document, new Event("visibilitychange"));
      },
    ],
    ["the panel closes", () => toggle()],
  ])("ends a drag when %s", (_, end) => {
    setUp(true);
    toggle();
    const edge = screen.getByRole("separator");
    edge.setPointerCapture = () => {};

    fireEvent.pointerDown(edge, { button: 0, clientX: 900, pointerId: 1 });
    fireEvent.pointerMove(edge, { clientX: 850, pointerId: 1, buttons: 1 });
    expect(cover()).not.toBeNull();
    act(() => {
      end(edge);
    });
    expect(cover()).toBeNull();
    expect(window.localStorage.getItem("ivy:details-panel-width")).toBe("650");
    // @ts-expect-error -- the stub set above
    delete document.hidden;
  });

  it("keeps a drag going on the cover while the button is held", () => {
    const { panel } = setUp(true);
    toggle();
    const edge = screen.getByRole("separator");
    edge.setPointerCapture = () => {};

    fireEvent.pointerDown(edge, { button: 0, clientX: 900, pointerId: 1 });
    fireEvent.pointerMove(cover()!, { clientX: 800, buttons: 1 });
    expect(panel().style.width).toBe("700px");
    fireEvent.pointerUp(cover()!);
    expect(cover()).toBeNull();
    expect(window.localStorage.getItem("ivy:details-panel-width")).toBe("700");
  });

  it("opens at the remembered width, and closes to nothing", () => {
    window.localStorage.setItem("ivy:details-panel-width", "720");
    const { panel } = setUp(true);
    toggle();
    expect(panel().style.width).toBe("720px");

    toggle();
    expect(panel().style.width).toBe("0px");
    expect(panel().hasAttribute("inert")).toBe(true);
    expect(screen.queryByRole("separator")).toBeNull();
  });

  it("takes the full width on a small screen, with no edge to drag", () => {
    const { panel } = setUp(false);
    toggle();
    expect(panel().style.width).toBe(`${ROOM}px`);
    expect(screen.queryByRole("separator")).toBeNull();
  });
});
