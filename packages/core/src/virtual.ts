import { bump } from "./counters.js";

export interface VirtualWindow {
  readonly startIndex: number;
  readonly endIndex: number;
  readonly offsetY: number;
  readonly totalHeight: number;
}

/**
 * All virtualization math lives here. No app may use a virtualization library; the
 * frameworks render this result and nothing else. One-sided library use invalidates the
 * measurement.
 */
export function computeWindow(
  scrollTop: number,
  rowHeight: number,
  viewportHeight: number,
  total: number,
  overscan: number,
): VirtualWindow {
  if (__BENCH_LEVEL__ >= 1) bump("computeWindowCalls");
  const first = Math.floor(scrollTop / rowHeight);
  const visible = Math.ceil(viewportHeight / rowHeight);
  const startIndex = Math.max(0, first - overscan);
  const endIndex = Math.min(total, first + visible + overscan);
  return {
    startIndex,
    endIndex,
    offsetY: startIndex * rowHeight,
    totalHeight: total * rowHeight,
  };
}
