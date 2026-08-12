import { test, expect } from "@playwright/test";
import { cpus } from "node:os";
import { appUrl, presentApps, type AppEntry } from "./apps.js";
import { INIT_SCRIPT } from "./instrument.js";
import { appendRow } from "./jsonl.js";
import { heapSample, collectOnly, type HeapSample } from "./heap.js";
import { rotate } from "./order.js";
import C from "../packages/core/src/constants.json" with { type: "json" };

const ROUNDS = Number(process.env["BENCH_ROUNDS"] ?? 5);
const BATCH_ID = process.env["BENCH_BATCH_ID"] ?? `adhoc-${process.pid}`;
const CPU_COUNT = cpus().length;

/** Pearson r, and Theil-Sen as the robust companion: a V8 heap series is often a sawtooth, on
 *  which r and an OLS slope are dominated by where the series starts and ends. */
function pearson(xs: number[], ys: number[]): number | null {
  const n = xs.length;
  if (n < 3) return null;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < n; i++) {
    const a = xs[i]! - mx;
    const b = ys[i]! - my;
    num += a * b;
    dx += a * a;
    dy += b * b;
  }
  return dx === 0 || dy === 0 ? null : num / Math.sqrt(dx * dy);
}

function theilSen(xs: number[], ys: number[]): number | null {
  const slopes: number[] = [];
  for (let i = 0; i < xs.length; i++) {
    for (let j = i + 1; j < xs.length; j++) {
      const dx = xs[j]! - xs[i]!;
      if (dx !== 0) slopes.push((ys[j]! - ys[i]!) / dx);
    }
  }
  if (slopes.length === 0) return null;
  slopes.sort((a, b) => a - b);
  return slopes[Math.floor(slopes.length / 2)]!;
}

const apps = presentApps();

for (let round = 0; round < ROUNDS; round++) {
  const ordered: AppEntry[] = apps.length > 0 ? rotate(apps, round) : [];
  for (let slot = 0; slot < ordered.length; slot++) {
    const app = ordered[slot]!;
    // The ambient-drift control is the same 20 windows with no mount/unmount, so the reported
    // slope is action minus control rather than ambient drift published as a leak.
    for (const controlKind of ["action", "ambient"] as const) {
      const label = `r${round} slot${slot} ${app.name} ${controlKind}`;

      test(`S7 ${label}`, async ({ page, browser }) => {
        const client = await page.context().newCDPSession(page);
        await page.addInitScript({ content: INIT_SCRIPT });
        page.on("pageerror", (e) => process.stdout.write(`[pageerror:${app.name}] ${e.message}\n`));

        await page.goto(
          appUrl(app, "l0", {
            scenario: "s7",
            level: "L0",
            detector: "none",
            countDom: "0",
            observerAttached: "0",
          }),
          { waitUntil: "load" },
        );
        await page.waitForFunction(() => typeof window.__BENCH_APP__ !== "undefined");

        await page.evaluate(() => window.__BENCH_APP__.s7.mount());
        await page.evaluate(() => window.__BENCH_APP__.settled());

        const nodesAtStart = await page.evaluate(() => document.getElementsByTagName("*").length);
        const series: HeapSample[] = [];
        const nodeCounts: number[] = [];

        for (let cycle = 0; cycle < C.S7_CYCLES; cycle++) {
          if (controlKind === "action") {
            await page.evaluate(() => window.__BENCH_APP__.s7.cycle());
            await page.evaluate(() => window.__BENCH_APP__.settled());
          } else {
            await page.waitForTimeout(40);
          }
          series.push(await heapSample(client));
          nodeCounts.push(await page.evaluate(() => document.getElementsByTagName("*").length));
        }

        // The WeakRef probe. Everything stays in the page: only the boolean crosses the boundary,
        // and deref happens in a LATER task than the forced collection, because deref pins its
        // target until the end of the current microtask checkpoint.
        await page.evaluate(() => window.__BENCH_APP__.s7.installSentinel());
        await page.evaluate(() => window.__BENCH_APP__.s7.dropSentinel());
        await page.evaluate(() => window.__BENCH_APP__.settled());
        await collectOnly(client);
        await page.waitForTimeout(50);
        const sentinelCollected = await page.evaluate(() =>
          window.__BENCH_APP__.s7.probeSentinelCollected(),
        );
        const sentinelFinalized = await page.evaluate(() =>
          window.__BENCH_APP__.s7.probeSentinelFinalized(),
        );

        const cycles = series.map((_s, i) => i);
        const used = series.map((s) => s.usedSize);
        const backing = series.map((s) => s.backingStorageSize);
        const embedder = series.map((s) => s.embedderHeapUsedSize);
        const nodesAtEnd = nodeCounts[nodeCounts.length - 1] ?? nodesAtStart;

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
          scenario: "s7",
          subMode: "spread",
          container: "n/a",
          read: "n/a",
          direction: "n/a",
          pacing: "fixed",
          consumers: 0,
          items: C.S4_NODES,
          readyFraction: 0,
          controlKind,
          level: "L0",
          observerAttached: false,
          coreMode: "inline",
          order: "rotation",
          windowMs: C.WINDOW_MS,
          minify: process.env["BENCH_DIAGNOSTIC"] !== "1",
          server: "preview",
          scope: "headline",
          runsPerRound: ordered.length * 2,
          passSet: ["L0"],
          metrics: {
            // Pearson r is the requirement's statistic and is reported as a decision input.
            pearsonUsed: pearson(cycles, used),
            pearsonEmbedder: pearson(cycles, embedder),
            // Theil-Sen is the robust cross-check; a disagreement with r is itself reported.
            theilSenUsedBytesPerCycle: theilSen(cycles, used),
            theilSenBackingBytesPerCycle: theilSen(cycles, backing),
            theilSenEmbedderBytesPerCycle: theilSen(cycles, embedder),
            lateMinusEarlyUsed: (used[19] ?? 0) - (used[4] ?? 0),
            lateMinusEarlyEmbedder: (embedder[19] ?? 0) - (embedder[4] ?? 0),
            nodesAtStart,
            nodesAtEnd,
            nodeReturnDelta: nodesAtEnd - nodesAtStart,
          },
          probes: { sentinelCollected, sentinelFinalized },
          series: { heapCycles: series, nodeCounts },
          renderer: "n/a",
          gpuMode: process.env["BENCH_GPU"] ?? "gpu",
          chromiumVersion: browser.version(),
          cpuCount: CPU_COUNT,
          counters: {},
          violations: [],
        });

        // A retained subtree is the scenario's RESULT, not a run failure: classifying it as a
        // failure would mean S7 could only ever report "no leak".
        process.stdout.write(
          `[s7] ${app.name} ${controlKind} theilSenUsed=${theilSen(cycles, used)?.toFixed(0)} ` +
            `nodeDelta=${nodesAtEnd - nodesAtStart} sentinelCollected=${sentinelCollected}\n`,
        );

        await page.goto("about:blank");
        await collectOnly(client);
        await page.waitForTimeout(C.WASHOUT_IDLE_MS);
      });
    }
  }
}
