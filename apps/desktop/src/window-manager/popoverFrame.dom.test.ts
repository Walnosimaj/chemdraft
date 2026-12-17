// @vitest-environment jsdom
import { clearMocks, mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  currentWindowLogicalPosition, monitorLogicalWorkAreaAt, monitorPlacementAreaAt, placePopoverWindow,
  setCurrentWindowLogicalPosition
} from "./index";

// The native side's measurement of a popover at 200%: 11 px of invisible border before the visible
// frame, which runs 4 px past the content (top 1, bottom 4), over the window's scale.
const windowFrame = { left: 5.5, top: 0.5, right: 2, bottom: 2 };
const area = {
  left: 0, top: 0, right: 1652, bottom: 1037, workArea: { left: 0, top: 0, right: 1652, bottom: 989 },
  unitsPerLogicalPixel: 1, scale: 2
};
const invoke = vi.fn((_command: string, _args?: unknown): unknown => undefined);

beforeEach(() => {
  mockWindows("toolset-popover-core.main");
  invoke.mockReset();
  mockIPC(invoke);
});

afterEach(() => {
  clearMocks();
});

it("hands the popover its own visible-frame insets with the monitor's work area", async () => {
  invoke.mockImplementation(command => command === "monitor_logical_bounds_at" ? { ...area, windowFrame } : undefined);
  const placement = await monitorPlacementAreaAt(1600, 300);
  expect(placement).toEqual({ workArea: area.workArea, scale: 2, frame: windowFrame });
  // The Text-150 ring flyout (90 CSS px at page ratio 3) beside the right edge: its visible frame
  // ends at the work area's right edge, 3304 physical px, not 15 px past it.
  const placed = placePopoverWindow({
    anchor: { x: 1612, y: 300 }, cssSize: { width: 90, height: 90 }, platform: "windows", pageRatio: 3,
    area: placement, frame: placement?.frame
  });
  expect((placed.x + windowFrame.left + 135 + windowFrame.right) * 2).toBe(3304);
});

it("reads no frame from an older native side or a malformed one", async () => {
  invoke.mockImplementation(command => command === "monitor_logical_bounds_at" ? area : undefined);
  expect(await monitorPlacementAreaAt(1600, 300)).toEqual({ workArea: area.workArea, scale: 2 });
  invoke.mockImplementation(command => command === "monitor_logical_bounds_at"
    ? { ...area, windowFrame: { left: "11", top: 0, right: 4, bottom: 4 } } : undefined);
  expect(await monitorPlacementAreaAt(1600, 300)).toEqual({ workArea: area.workArea, scale: 2 });
});

it("reports the tooltip's frame with its outer position and scale only", async () => {
  invoke.mockImplementation(command => command === "window_logical_position"
    ? { x: 10, y: 20, scale: 2, frame: windowFrame } : undefined);
  expect(await currentWindowLogicalPosition("outer", { includeScale: true }))
    .toEqual({ x: 10, y: 20, scale: 2, frame: windowFrame });
  expect(await currentWindowLogicalPosition("outer")).toEqual({ x: 10, y: 20 });
  expect(await currentWindowLogicalPosition("inner", { includeScale: true })).toEqual({ x: 10, y: 20, scale: 2 });
});

function argsOf(command: string): unknown[] {
  return invoke.mock.calls.filter(([name]) => name === command).map(([, args]) => args);
}

it("sends a popover's toolset id with its move, so its owner's scale picks the monitor", async () => {
  await setCurrentWindowLogicalPosition({ x: 10, y: 20 }, "core.art");
  await setCurrentWindowLogicalPosition({ x: 10, y: 20 });
  const moves = argsOf("set_current_window_global_position");
  expect(moves).toHaveLength(2);
  expect(moves[0]).toStrictEqual({ x: 10, y: 20, toolsetId: "core.art" });
  // Without an id the arguments stay as they were: the native side uses the window's own scale.
  expect(moves[1]).toStrictEqual({ x: 10, y: 20 });
});

it("sends the toolset id with a work-area query, as the move does", async () => {
  invoke.mockImplementation(command => command === "monitor_logical_bounds_at" ? area : undefined);
  expect(await monitorLogicalWorkAreaAt(200, 80, "core.art")).toEqual(area.workArea);
  expect(argsOf("monitor_logical_bounds_at")).toStrictEqual([{ x: 200, y: 80, toolsetId: "core.art" }]);
});
