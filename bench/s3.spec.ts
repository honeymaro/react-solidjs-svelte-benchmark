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
 * S3: 18,000 rows, about 20 visible, all virtualization math in core.computeWindow and all
 * filtering in core.filterByQuery - no virtualization library in any app.
 *
 * The keystrokes go in at the requirements' mandated fixed 40 ms interval. The control types the
 * same characters with the app unsubscribed, so the handler writes to a non-reactive variable:
 * same stimulus, no state update.
 */
const ROWS = [
  { controlKind: "action", subscribed: true },
  { controlKind: "unsubscribed", subscribed: false },
] as const;

const apps = presentApps();

for (let round = 0; round < ROUNDS; round++) {
  const ordered: AppEntry[] = apps.length > 0 ? rotate(apps, round) : [];
  for (let slot = 0; slot < ordered.length; slot++) {
    const app = ordered[slot]!;
    for (const level of ["L0", "L1", "L0M"] as const) {
      for (const row of ROWS) {
        const label = `r${round} slot${slot} ${app.name} ${level} ${row.controlKind}`;

        test(`S3 ${label}`, async ({ page, browser }) => {
          const client = await page.context().newCDPSession(page);
          await page.addInitScript({ content: INIT_SCRIPT });
          page.on("pageerror", (e) => process.stdout.write(`[pageerror:${app.name}] ${e.message}\n`));

          const build = level === "L1" ? "l1" : "l0";
          const detector = level === "L0" ? "poll" : level === "L0M" ? "mo" : "none";
          await page.goto(
            appUrl(app, build, {
              scenario: "s3",
              level,
              detector,
              countDom: level === "L1" ? "1" : "0",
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

          await page.evaluate((rows) => window.__BENCH_APP__.s3.mount(rows), C.S3_ROWS);
          await page.evaluate((on) => window.__BENCH_APP__.s3.setSubscribed(on), row.subscribed);
          await page.evaluate(() => window.__BENCH_APP__.settled());

          const rowsBefore = await page.evaluate(() => window.__BENCH_APP__.s3.renderedRowCount());
          await page.evaluate(() => {
            window.__BENCH_APP__.counters.reset();
            window.__BENCH_H__.longtasks.length = 0;
            window.__BENCH_H__.loafs.length = 0;
            if (window.__BENCH_H__.countDom) window.__BENCH_H__.resetDom();
          });

          // The window opens here and is the same fixed 3000 ms as every other scenario.
          const windowStart = await page.evaluate(() => performance.now());
          const selector = await page.evaluate(() => window.__BENCH_APP__.s3.inputSelector());
          await page.click(selector);
          const t0 = Date.now();
          // The mandated fixed 40 ms interval, 5 characters (4 typed plus the click focus).
          await page.type(selector, C.S3_KEYSTROKES, { delay: C.S3_KEYSTROKE_INTERVAL_MS });
          const typedMs = Date.now() - t0;
          await page.evaluate(() => window.__BENCH_APP__.settled());

          const collected = await page.evaluate(
            ([start, windowMs]) => {
              const H = window.__BENCH_H__;
              const end = start + windowMs;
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
                if (e.startTime >= start && e.startTime < end) loafBlocking += e.blockingDuration ?? 0;
              }
              return {
                blocking,
                longestTask: longest,
                loafBlockingDuration: loafBlocking,
                counters: window.__BENCH_APP__.counters.read(),
                domOps: H.countDom ? H.readDom() : null,
                observersConstructed: H.observersConstructed,
                violations: H.violations.slice(),
              };
            },
            [windowStart, C.WINDOW_MS] as const,
          );

          const rowsAfter = await page.evaluate(() => window.__BENCH_APP__.s3.renderedRowCount());
          const parity = await page.evaluate(() => {
            const core = window.__BENCH_CORE__;
            return {
              counts: core.countNodes(document),
              wholeDocument: document.getElementsByTagName("*").length,
              hash: core.domShapeHash(document.getElementById("s3-list") ?? document.body),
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
            scenario: "s3",
            subMode: "uncontrolled",
            container: "n/a",
            read: "n/a",
            direction: "n/a",
            pacing: "fixed",
            consumers: 0,
            items: C.S3_ROWS,
            readyFraction: 1,
            controlKind: row.controlKind,
            level,
            observerAttached: false,
            coreMode: "inline",
            order: "rotation",
            windowMs: C.WINDOW_MS,
            minify: process.env["BENCH_DIAGNOSTIC"] !== "1",
            server: "preview",
            scope: "headline",
            runsPerRound: ordered.length * 3 * ROWS.length,
            passSet: ["L0", "L1", "L0M"],
            metrics: {
              blocking: collected.blocking,
              longestTask: collected.longestTask,
              loafBlockingDuration: collected.loafBlockingDuration,
              typedMs,
              renderedRowsBefore: rowsBefore,
              renderedRowsAfter: rowsAfter,
            },
            counters: collected.counters,
            domOps: collected.domOps,
            observersConstructed: collected.observersConstructed,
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
            violations: collected.violations,
          });

          expect(collected.violations, JSON.stringify(collected.violations)).toEqual([]);
          if (level === "L0") {
            expect(Object.keys(collected.counters), "L0 must execute no counter").toEqual([]);
          }

          await page.goto("about:blank");
          await collectOnly(client);
          await page.waitForTimeout(C.WASHOUT_IDLE_MS);
        });
      }
    }
  }
}
