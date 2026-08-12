import { bump } from "./counters.js";

/**
 * S6 stub for an external widget with its own internal state (a map, chart, or grid).
 * The verdict is by count, so it is independent of CPU load.
 *
 * `destroyWhileMounted` and `destroyAfterUnmount` are recorded separately: a single
 * `create === 1` column cannot distinguish "recreated cleanly" from "recreated while
 * leaking the previous instance", and the leaking case is the one that maps to the
 * product bug (a widget's scroll position, sort order, or zoom level resetting).
 *
 * `mergedActions` is a TIMESTAMP COMPARISON, not a counter increment, so it survives the
 * L0 build's dead-code elimination and is exempt by name from the counter-identifier ban.
 * Without it, an `update < 10` caused by two writes coalescing in one task would be
 * reported as a widget correctness failure.
 */
export interface StubWidget {
  update(value: number): void;
  destroy(): void;
  readonly instanceId: number;
}

let nextInstanceId = 1;
let mounted = false;
let lastUpdateTask = -1;
let mergedUpdates = 0;
let taskSeq = 0;

export function setWidgetMounted(value: boolean): void {
  mounted = value;
}

export function widgetMergedActions(): number {
  return mergedUpdates;
}

export function resetWidgetState(): void {
  nextInstanceId = 1;
  mounted = false;
  lastUpdateTask = -1;
  mergedUpdates = 0;
  taskSeq = 0;
}

/** Called by the harness at the start of every task it schedules. */
export function markTask(): void {
  taskSeq++;
}

export function createStubWidget(host: Element): StubWidget {
  if (__BENCH_LEVEL__ >= 1) bump("widget.create");
  const instanceId = nextInstanceId++;
  const node = document.createElement("span");
  node.dataset["widget"] = String(instanceId);
  host.appendChild(node);
  let destroyed = false;
  return {
    instanceId,
    update(value: number): void {
      if (__BENCH_LEVEL__ >= 1) bump("widget.update");
      if (lastUpdateTask === taskSeq) mergedUpdates++;
      lastUpdateTask = taskSeq;
      node.textContent = String(value);
    },
    destroy(): void {
      if (destroyed) return;
      destroyed = true;
      if (__BENCH_LEVEL__ >= 1) {
        bump(mounted ? "widget.destroyWhileMounted" : "widget.destroyAfterUnmount");
      }
      node.remove();
    },
  };
}
