import { test, expect } from "@playwright/test";
import { cpus } from "node:os";
import { appUrl, presentApps, type AppEntry } from "./apps.js";
import { INIT_SCRIPT } from "./instrument.js";
import { appendRow } from "./jsonl.js";
import { collectOnly } from "./heap.js";
import { rotate } from "./order.js";
import C from "../packages/core/src/constants.json" with { type: "json" };

const ROUNDS = Number(process.env["BENCH_ROUNDS"] ?? 5);
const BATCH_ID = process.env["BENCH_BATCH_ID"] ?? `adhoc-${process.pid}`;
const GPU_MODE = process.env["BENCH_GPU"] ?? "gpu";
const CPU_COUNT = cpus().length;

/**
 * S5: 1,000 independent values, 10 of them updated on every animation frame for 3 s, with the
 * batch chosen by core.nextBatch so the update pattern is identical in every app.
 *
 * Controls: `empty-raf` is the identical rAF chain with the same frame count and zero state
 * updates - it is also where the expected frame interval comes from, since a control with no rAF
 * loop measures a regime that does not exist in the action run. `plain-vars` writes the same ten
 * values to non-reactive variables, isolating the reactivity layer from the arithmetic.
 *
 * `empty` runs FIRST in every (app, round) so its median interval is available to the rows that
 * need it. The first revision derived expectedInterval from each row's own median, which makes
 * `sustainedFrameRateRatio` identically 1.0 by construction and scores a steadily half-rate app
 * as zero dropped frames - the exact failure the control exists to prevent.
 */
const KINDS = ["empty", "update", "plainVars"] as const;
/** L1 runs the action kind only: its purpose is consumerUpdates, which no control produces. */
const LEVELS_FOR_KIND = (kind: (typeof KINDS)[number]) =>
  kind === "update"
    ? ([
        { level: "L0" as const, build: "l0" as const },
        { level: "L1" as const, build: "l1" as const },
      ] as const)
    : ([{ level: "L0" as const, build: "l0" as const }] as const);

/** Per (app, round) expected frame interval, measured by that cell's own empty-raf control. */
const emptyInterval = new Map<string, number>();

const apps = presentApps();

for (let round = 0; round < ROUNDS; round++) {
  const ordered: AppEntry[] = apps.length > 0 ? rotate(apps, round) : [];
  for (let slot = 0; slot < ordered.length; slot++) {
    const app = ordered[slot]!;
    for (const kind of KINDS) {
      for (const pass of LEVELS_FOR_KIND(kind)) {
        const label = `r${round} slot${slot} ${app.name} ${kind} ${pass.level}`;

        test(`S5 ${label}`, async ({ page, browser }) => {
          const client = await page.context().newCDPSession(page);
          await page.addInitScript({ content: INIT_SCRIPT });
          page.on("pageerror", (e) =>
            process.stdout.write(`[pageerror:${app.name}] ${e.message}\n`),
          );

          await page.goto(
            appUrl(app, pass.build, {
              scenario: "s5",
              level: pass.level,
              detector: "none",
              countDom: "0",
              observerAttached: "0",
            }),
            { waitUntil: "load" },
          );
          await page.waitForFunction(() => typeof window.__BENCH_APP__ !== "undefined");

          const renderer = await page.evaluate(() => {
            const c = document.createElement("canvas");
            const gl = c.getContext("webgl") as WebGLRenderingContext | null;
            if (gl === null) return "no-webgl";
            const ext = gl.getExtension("WEBGL_debug_renderer_info");
            return ext === null ? "none" : String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL));
          });
          if (GPU_MODE === "gpu") {
            expect(/SwiftShader|Software/i.test(renderer), renderer).toBe(false);
          }

          await page.evaluate((count) => window.__BENCH_APP__.s5.mount(count), C.S5_VALUES);
          await page.evaluate(() => window.__BENCH_APP__.settled());

          const result = await page.evaluate(
            ([durationMs, updateKind]) => {
              const H = window.__BENCH_H__;
              const app5 = window.__BENCH_APP__;
              app5.counters.reset();
              H.longtasks.length = 0;
              H.loafs.length = 0;
              return new Promise<{
                deltas: number[];
                rafWork: number[];
                blocking: number;
                longestTask: number;
                loafBlockingDuration: number;
                counters: Record<string, number>;
                observersConstructed: number;
                violations: unknown[];
              }>((resolve) => {
                const deltas: number[] = [];
                const rafWork: number[] = [];
                let frame = 0;
                let last = -1;
                const start = performance.now();
                const step = (ts: number) => {
                  if (last >= 0) deltas.push(ts - last);
                  last = ts;
                  const t0 = performance.now();
                  app5.s5.tick(frame, updateKind as "update" | "empty" | "plainVars");
                  rafWork.push(performance.now() - t0);
                  frame++;
                  if (performance.now() - start < durationMs) {
                    requestAnimationFrame(step);
                    return;
                  }
                  const end = start + durationMs;
                  let blocking = 0;
                  let longest = 0;
                  for (const e of H.longtasks as { startTime: number; duration: number }[]) {
                    if (e.startTime >= start && e.startTime < end) {
                      blocking += Math.max(0, e.duration - 50);
                      longest = Math.max(longest, e.duration);
                    }
                  }
                  let loafBlocking = 0;
                  for (const e of H.loafs as { startTime: number; blockingDuration?: number }[]) {
                    if (e.startTime >= start && e.startTime < end) {
                      loafBlocking += e.blockingDuration ?? 0;
                    }
                  }
                  resolve({
                    deltas,
                    rafWork,
                    blocking,
                    longestTask: longest,
                    loafBlockingDuration: loafBlocking,
                    counters: app5.counters.read(),
                    observersConstructed: H.observersConstructed,
                    violations: H.violations.slice(),
                  });
                };
                requestAnimationFrame(step);
              });
            },
            [C.S5_DURATION_MS, kind === "plainVars" ? "plainVars" : kind] as const,
          );

          const sorted = [...result.deltas].sort((a, b) => a - b);
          const q = (p: number) =>
            sorted.length === 0 ? null : sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]!;
          const medianDelta = q(0.5);

          // The empty-raf control defines the cell's frame cadence; the action and plain-vars rows
          // are measured against it, so a uniformly slower app scores dropped frames instead of
          // silently renormalizing its own slowness away.
          const cacheKey = `${app.name}|${round}`;
          if (kind === "empty" && medianDelta !== null) emptyInterval.set(cacheKey, medianDelta);
          const controlInterval = emptyInterval.get(cacheKey) ?? null;
          const expectedInterval = controlInterval ?? medianDelta ?? 0;
          const intervalSource = controlInterval !== null ? "empty-raf" : "self";

          let dropped = 0;
          if (expectedInterval > 0) {
            for (const d of result.deltas) {
              dropped += Math.max(0, Math.round(d / expectedInterval) - 1);
            }
          }
          let droppedSelf = 0;
          if (medianDelta !== null && medianDelta > 0) {
            for (const d of result.deltas) droppedSelf += Math.max(0, Math.round(d / medianDelta) - 1);
          }
          const workSorted = [...result.rafWork].sort((a, b) => a - b);

          appendRow({
            ts: new Date().toISOString(),
            batchId: BATCH_ID,
            app: app.name,
            framework: app.framework,
            variant: app.variant,
            host: app.host,
            round,
            slot,
            blockSlot: 0,
            replicate: false,
            scenario: "s5",
            subMode: "fine",
            container: "n/a",
            read: "n/a",
            direction: "n/a",
            pacing: "fixed",
            consumers: C.S5_VALUES,
            items: C.S5_VALUES,
            readyFraction: 0,
            controlKind: kind === "update" ? "action" : kind === "empty" ? "empty-raf" : "plain-vars",
            level: pass.level,
            observerAttached: false,
            coreMode: "inline",
            order: "rotation",
            windowMs: C.S5_DURATION_MS,
            minify: process.env["BENCH_DIAGNOSTIC"] !== "1",
            server: "preview",
            scope: "headline",
            runsPerRound: ordered.length * (KINDS.length + 1),
            passSet: [pass.level],
            metrics: {
              blocking: result.blocking,
              longestTask: result.longestTask,
              loafBlockingDuration: result.loafBlockingDuration,
              frames: result.deltas.length + 1,
              maxFrameMs: sorted.length === 0 ? null : sorted[sorted.length - 1]!,
              p50FrameMs: q(0.5),
              p95FrameMs: q(0.95),
              p99FrameMs: q(0.99),
              medianDelta,
              expectedInterval,
              droppedFrames: dropped,
              droppedFramesSelfNormalized: droppedSelf,
              sustainedFrameRateRatio:
                expectedInterval > 0 && medianDelta !== null ? medianDelta / expectedInterval : null,
              rafWorkMedian:
                workSorted.length === 0 ? null : workSorted[Math.floor(workSorted.length / 2)]!,
              rafWorkMax: workSorted.length === 0 ? null : workSorted[workSorted.length - 1]!,
            },
            intervalSource,
            series: { frameDeltas: result.deltas, rafWork: result.rafWork },
            counters: result.counters,
            observersConstructed: result.observersConstructed,
            renderer,
            gpuMode: GPU_MODE,
            chromiumVersion: browser.version(),
            cpuCount: CPU_COUNT,
            violations: result.violations,
          });

          expect(result.violations, JSON.stringify(result.violations)).toEqual([]);
          expect(result.deltas.length, "S5 must observe animation frames").toBeGreaterThan(10);

          process.stdout.write(
            `[s5] ${app.name} ${kind} ${pass.level} frames=${result.deltas.length + 1} ` +
              `p95=${(q(0.95) ?? 0).toFixed(1)} max=${(sorted[sorted.length - 1] ?? 0).toFixed(1)} ` +
              `dropped=${dropped} (${intervalSource}) consumerUpdates=${result.counters["consumerUpdates"] ?? "-"}\n`,
          );

          await page.goto("about:blank");
          await collectOnly(client);
          await page.waitForTimeout(C.WASHOUT_IDLE_MS);
        });
      }
    }
  }
}
