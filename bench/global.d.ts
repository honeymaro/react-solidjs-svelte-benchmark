// Page-side globals the harness reaches through page.evaluate. Loosely typed on purpose:
// the harness must not depend on any app's build output for its types.
import type * as Core from "@bench/core";
import type { BenchApp } from "@bench/core";

export interface ActionRecord {
  index: number;
  to: string;
  targetMs: number;
  actualMs: number;
  scheduleOverrunMs: number;
  framesToUpdate?: number | null;
  actionToNextFrameMs?: number | null;
  phaseOffsetMs: number | null;
  actionToWriteTaskEndMs?: number | null;
  mutationRecordCount?: number;
  counterDelta: Record<string, number>;
  completedInWindow: boolean;
}

export interface RunResult {
  windowMs: number;
  blocking: number;
  blockingClipped: number;
  longestTask: number;
  preWindowTaskTail: number;
  loafBlockingDuration: number;
  loafCount: number;
  actions: ActionRecord[];
  actionsCompletedInWindow: number;
  windowOverflow: boolean;
  actionSequenceMs: number | null;
  mutationRecordCount?: number;
  tailWorkAfterWindowMs: number;
  counters: Record<string, number>;
  domOps: Record<string, number> | null;
  violations: unknown[];
  rawEntries: { longtask: unknown[]; loaf: unknown[] };
  supportedEntryTypes: string[];
}

export interface RunSpec {
  windowMs: number;
  actions: { index: number; to: string }[];
  intervalMs: number;
  pacing: "fixed" | "selfPaced";
  idleMs: number;
  detector: string;
  quiescenceMs: number;
  pollTimeoutMs: number;
  discardResult: boolean;
}

declare global {
  interface Window {
    __BENCH_APP__: BenchApp;
    __BENCH_CORE__: typeof Core;
    __BENCH_H__: {
      level: string;
      detector: string;
      observerAttached: boolean;
      countDom: boolean;
      violations: unknown[];
      supported: string[];
      resetDom(): void;
      readDom(): Record<string, number>;
      measureRefresh(frames: number): Promise<{ medianDelta: number; hz: number }>;
      run(spec: RunSpec): Promise<RunResult>;
    };
  }
}
