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
 * S4: a 300-node subtree toggled on and off, with exactly 4 data-* attributes per node so no
 * framework's class/style/id special-casing is in play. Three sub-modes, because "spread versus
 * static" ambiguously covers three cases: `spread` uses the attribute bag, `dynamic` binds the
 * same four fields individually, `static` uses four compile-time constants.
 *
 * TWO PASSES, and the split is load-bearing. The first revision ran L1 only, so every published
 * cycle time was measured with the DOM-op counters live - and this scenario performs 12,000
 * setAttribute and 3,000 cloneNode calls per row, each one routed through a patched prototype
 * method. That is the plan's own ledger #48 defect: a time series carrying counter work
 * proportional to the very quantity being compared. L0 carries the times, L1 carries the counts.
 */
const MODES = ["spread", "dynamic", "static"] as const;
const LEVELS = [
  { level: "L0" as const, build: "l0" as const, countDom: "0" },
  { level: "L1" as const, build: "l1" as const, countDom: "1" },
];
const CYCLES = 10;

const apps = presentApps();

for (let round = 0; round < ROUNDS; round++) {
  const ordered: AppEntry[] = apps.length > 0 ? rotate(apps, round) : [];
  for (let slot = 0; slot < ordered.length; slot++) {
    const app = ordered[slot]!;
    for (const mode of MODES) {
      for (const pass of LEVELS) {
        for (const controlKind of ["action", "noop"] as const) {
          const label = `r${round} slot${slot} ${app.name} ${mode} ${pass.level} ${controlKind}`;

          test(`S4 ${label}`, async ({ page, browser }) => {
            const client = await page.context().newCDPSession(page);
            await page.addInitScript({ content: INIT_SCRIPT });
            page.on("pageerror", (e) =>
              process.stdout.write(`[pageerror:${app.name}] ${e.message}\n`),
            );

            await page.goto(
              appUrl(app, pass.build, {
                scenario: "s4",
                level: pass.level,
                detector: "none",
                countDom: pass.countDom,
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

            await page.evaluate((m) => window.__BENCH_APP__.s4.mount(m), mode);
            await page.evaluate(() => window.__BENCH_APP__.settled());
            const mountedNodes = await page.evaluate(() => window.__BENCH_APP__.s4.nodeCount());

            const result = await page.evaluate(
              ([cycles, windowMs, isAction]) => {
                const H = window.__BENCH_H__;
                const app4 = window.__BENCH_APP__;
                app4.counters.reset();
                H.resetDom();
                H.longtasks.length = 0;
                H.loafs.length = 0;
                const start = performance.now();
                const before = document.getElementsByTagName("*").length;
                let minNodes = before;
                let maxNodes = before;
                if (isAction) {
                  for (let i = 0; i < cycles; i++) {
                    // Sampled BETWEEN the two phases. The first revision called s7.cycle(), which
                    // performs off-then-on as one unit, so the count was only ever read at the
                    // peak and nodeDelta was structurally 0 in every app - a harness artifact
                    // reported as a measurement.
                    app4.s4.toggle(false);
                    minNodes = Math.min(minNodes, document.getElementsByTagName("*").length);
                    app4.s4.toggle(true);
                    maxNodes = Math.max(maxNodes, document.getElementsByTagName("*").length);
                  }
                }
                const elapsed = performance.now() - start;
                const end = start + windowMs;
                let blocking = 0;
                let longest = 0;
                for (const e of H.longtasks as { startTime: number; duration: number }[]) {
                  if (e.startTime >= start && e.startTime < end) {
                    blocking += Math.max(0, e.duration - 50);
                    longest = Math.max(longest, e.duration);
                  }
                }
                return {
                  blocking,
                  longestTask: longest,
                  cycleMs: elapsed,
                  nodeDelta: maxNodes - minNodes,
                  minNodes,
                  maxNodes,
                  counters: app4.counters.read(),
                  domOps: H.readDom(),
                  observersConstructed: H.observersConstructed,
                  violations: H.violations.slice(),
                };
              },
              [CYCLES, C.WINDOW_MS, controlKind === "action"] as const,
            );

            const parity = await page.evaluate(() => {
              const core = window.__BENCH_CORE__;
              return {
                counts: core.countNodes(document),
                wholeDocument: document.getElementsByTagName("*").length,
                hash: core.domShapeHash(document.getElementById("s4-root") ?? document.body),
              };
            });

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
              scenario: "s4",
              subMode: mode,
              container: "n/a",
              read: "n/a",
              direction: "n/a",
              pacing: "fixed",
              consumers: 0,
              items: C.S4_NODES,
              readyFraction: 0,
              controlKind,
              level: pass.level,
              observerAttached: false,
              coreMode: "inline",
              order: "rotation",
              windowMs: C.WINDOW_MS,
              minify: process.env["BENCH_DIAGNOSTIC"] !== "1",
              server: "preview",
              scope: "headline",
              runsPerRound: ordered.length * MODES.length * LEVELS.length * 2,
              passSet: [pass.level],
              metrics: {
                blocking: result.blocking,
                longestTask: result.longestTask,
                cycleMs: result.cycleMs,
                cycles: controlKind === "action" ? CYCLES : 0,
                mountedNodes,
                nodeDelta: result.nodeDelta,
                troughNodes: result.minNodes,
                peakNodes: result.maxNodes,
              },
              counters: result.counters,
              domOps: result.domOps,
              observersConstructed: result.observersConstructed,
              domNodes: {
                total: parity.counts.total,
                element: parity.counts.element,
                text: parity.counts.text,
                emptyText: parity.counts.emptyText,
                comment: parity.counts.comment,
                wholeDocument: parity.wholeDocument,
              },
              domShapeHash: parity.hash,
              renderer,
              gpuMode: GPU_MODE,
              chromiumVersion: browser.version(),
              cpuCount: CPU_COUNT,
              violations: result.violations,
            });

            expect(result.violations, JSON.stringify(result.violations)).toEqual([]);
            expect(mountedNodes, "S4 must mount exactly the pinned node count").toBe(C.S4_NODES);
            // The toggle has to actually remove the subtree. The first revision's React arm
            // scheduled both phases outside flushSync's callback, so React coalesced them, saw
            // the final state equal the current state, bailed out, and recorded zero DOM work.
            if (controlKind === "action") {
              expect(
                result.nodeDelta,
                "the toggle must remove and restore the subtree",
              ).toBeGreaterThanOrEqual(C.S4_NODES);
            }

            process.stdout.write(
              `[s4] ${app.name} ${mode} ${pass.level} ${controlKind} cycleMs=${result.cycleMs.toFixed(1)} ` +
                `nodeDelta=${result.nodeDelta} setAttribute=${result.domOps["setAttribute"] ?? 0} ` +
                `cloneNode=${result.domOps["cloneNode"] ?? 0} createElement=${result.domOps["createElement"] ?? 0}\n`,
            );

            await page.goto("about:blank");
            await collectOnly(client);
            await page.waitForTimeout(C.WASHOUT_IDLE_MS);
          });
        }
      }
    }
  }
}
