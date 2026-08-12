import { test, expect, type Page, type CDPSession } from "@playwright/test";
import { cpus } from "node:os";
import { appUrl, presentApps, BASELINE, type AppEntry } from "./apps.js";
import { INIT_SCRIPT } from "./instrument.js";
import { appendRow } from "./jsonl.js";
import { collectOnly } from "./heap.js";
import { orderArms, type Arm, type OrderedArm } from "./order.js";
import { requiredKeys, WINDOW_MS, type Level, type Pacing } from "./metrics.js";
// Node ESM requires the import attribute; Vite handles the same file for the page side.
import C from "../packages/core/src/constants.json" with { type: "json" };

const ROUNDS = Number(process.env["BENCH_ROUNDS"] ?? 5);
const SCOPE = process.env["BENCH_SCOPE"] ?? "headline";
const BATCH_ID = process.env["BENCH_BATCH_ID"] ?? `adhoc-${process.pid}`;
const GPU_MODE = process.env["BENCH_GPU"] ?? "gpu";
const CORE_MODE = process.env["BENCH_CORE_EXTERNAL"] === "1" ? "external" : "inline";
const NOISE = process.env["BENCH_NOISE"] === "1";
const CPU_COUNT = cpus().length;

const CONTROL_KINDS = ["noop", "mountOnly", "toggleOnly"] as const;
type ControlKind = "action" | (typeof CONTROL_KINDS)[number];

interface RowPlan {
  level: Level;
  pacing: Pacing;
  direction: "toReady" | "toIdle";
  controlKind: ControlKind;
  observerAttached: boolean;
}

/**
 * 19 windows per arm per round: 2 directions x fixed at 3 passes (6), 2 directions x
 * self-paced at L0 and L0M only (4), 3 control kinds x 3 passes (9). Self-paced exists
 * only where a completion detector does; L1 has neither the rAF poll nor the observer.
 */
function rowPlans(): RowPlan[] {
  if (NOISE) {
    // Step 2a row set: 1 fixed action row at 3 passes + 1 self-paced action row at L0 and
    // L0M + 1 no-op control at 3 passes + 1 observer-attached L0 row = 9 windows per
    // position. The ninth is what makes the L0M observer cost computable: it differences
    // `blocking` against the plain L0 row, same pass and same completion detector, and it
    // is excluded from every time series and every floor so it cannot contaminate the L0
    // series it exists to measure against.
    const rows: RowPlan[] = [];
    for (const level of ["L0", "L1", "L0M"] as Level[]) {
      rows.push({ level, pacing: "fixed", direction: "toReady", controlKind: "action", observerAttached: false });
    }
    for (const level of ["L0", "L0M"] as Level[]) {
      rows.push({ level, pacing: "selfPaced", direction: "toReady", controlKind: "action", observerAttached: false });
    }
    for (const level of ["L0", "L1", "L0M"] as Level[]) {
      rows.push({ level, pacing: "fixed", direction: "toReady", controlKind: "noop", observerAttached: false });
    }
    rows.push({ level: "L0", pacing: "fixed", direction: "toReady", controlKind: "action", observerAttached: true });
    return rows;
  }
  const rows: RowPlan[] = [];
  for (const direction of ["toReady", "toIdle"] as const) {
    for (const level of ["L0", "L1", "L0M"] as Level[]) {
      rows.push({ level, pacing: "fixed", direction, controlKind: "action", observerAttached: false });
    }
    for (const level of ["L0", "L0M"] as Level[]) {
      rows.push({ level, pacing: "selfPaced", direction, controlKind: "action", observerAttached: false });
    }
  }
  for (const controlKind of CONTROL_KINDS) {
    for (const level of ["L0", "L1", "L0M"] as Level[]) {
      rows.push({ level, pacing: "fixed", direction: "toReady", controlKind, observerAttached: false });
    }
  }
  return rows;
}

function armBlocks(apps: readonly AppEntry[]): Arm[][] {
  const shallow: Arm[] = apps.map((app) => ({
    app,
    container: "shallow" as const,
    consumers: C.S1_CONSUMERS,
    items: C.S1_ITEMS,
    replicate: false,
    block: 0,
  }));
  const blocks: Arm[][] = [shallow];
  if (SCOPE === "sweep") {
    const sweep: Arm[] = [];
    for (const consumers of [1, 5]) {
      for (const app of apps) {
        sweep.push({ app, container: "shallow", consumers, items: C.S1_ITEMS, replicate: false, block: 2 });
      }
    }
    blocks.push(sweep);
  }
  const baseline = apps.find((a) => a.name === BASELINE);
  // The noise batch is exactly the six positions; a seventh replicate of the same bytes
  // would add nothing it does not already measure.
  if (baseline !== undefined && !NOISE) {
    blocks.push([
      {
        app: baseline,
        container: "shallow",
        consumers: C.S1_CONSUMERS,
        items: C.S1_ITEMS,
        replicate: true,
        block: 3,
      },
    ]);
  }
  return blocks;
}

async function rendererString(page: Page): Promise<string> {
  return page.evaluate(() => {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl") as WebGLRenderingContext | null;
    if (gl === null) return "no-webgl";
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    if (ext === null) return "no-debug-renderer-info";
    return String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL));
  });
}

/** Identical washout between every run: about:blank, five-pass collection, fixed idle. */
async function washout(page: Page, client: CDPSession): Promise<void> {
  await page.goto("about:blank");
  await collectOnly(client);
  await page.waitForTimeout(C.WASHOUT_IDLE_MS);
}

const apps = presentApps();
const plans = rowPlans();

for (let round = 0; round < ROUNDS; round++) {
  const ordered: OrderedArm[] = apps.length > 0 ? orderArms(armBlocks(apps), round) : [];
  const runsPerRound = ordered.length * plans.length;

  for (const arm of ordered) {
    for (const plan of plans) {
      const subMode = `${arm.container}-length-${arm.consumers}c`;
      const label = [
        `r${round}`,
        `slot${arm.slot}`,
        arm.app.name,
        arm.container,
        `${arm.consumers}c`,
        plan.level,
        plan.pacing,
        plan.direction,
        plan.controlKind,
        plan.observerAttached ? "observerAttached" : "",
        arm.replicate ? "replicate" : "",
        NOISE ? arm.app.host : "",
      ]
        .filter(Boolean)
        .join(" ");

      test(`S1 ${label}`, async ({ page, browser }) => {
        const client = await page.context().newCDPSession(page);
        await page.addInitScript({ content: INIT_SCRIPT });
        page.on("pageerror", (e) => {
          process.stdout.write(`[pageerror:${arm.app.name}] ${e.message}\n`);
        });

        const build = plan.level === "L1" ? "l1" : "l0";
        const detector = plan.level === "L0" ? "poll" : plan.level === "L0M" ? "mo" : "none";
        const url = appUrl(arm.app, build, {
          scenario: "s1",
          level: plan.level,
          detector,
          countDom: plan.level === "L1" ? "1" : "0",
          observerAttached: plan.observerAttached ? "1" : "0",
          container: arm.container,
          read: "length",
          consumers: String(arm.consumers),
          items: String(arm.items),
        });

        await page.goto(url, { waitUntil: "load" });
        await page.waitForFunction(() => typeof window.__BENCH_APP__ !== "undefined");

        const renderer = await rendererString(page);
        if (GPU_MODE === "gpu") {
          expect(
            /SwiftShader|Software/i.test(renderer),
            `gpu mode must not be software-rendered, got: ${renderer}`,
          ).toBe(false);
        }

        const refresh = await page.evaluate(() => window.__BENCH_H__.measureRefresh(12));

        const shape = arm.container === "deep" ? "plain" : "counted";
        const cfg = {
          consumers: arm.consumers,
          items: arm.items,
          readyFraction: C.S1_READY_FRACTION,
          container: arm.container,
          read: "length" as const,
          shape: shape as "counted" | "plain",
        };

        // Deterministic action indices, asserted at generation time to hold the source
        // state. Ten distinct indices, so every action is a genuine change of a different
        // item rather than one index oscillating.
        const actionPlan = await page.evaluate(
          ([itemsN, readyFraction, direction, measured, warmup, itemShape]) => {
            const core = window.__BENCH_CORE__;
            const probe = core.makeItems(
              itemsN as number,
              readyFraction as number,
              itemShape as "counted" | "plain",
            );
            return core.planActions(
              probe,
              direction as "toReady" | "toIdle",
              measured as number,
              warmup as number,
              "length",
            );
          },
          [arm.items, C.S1_READY_FRACTION, plan.direction, C.S1_ACTIONS, C.S1_WARMUP_ACTIONS, shape] as const,
        );

        // mountOnly places the window over the mount, so mount cost is its own reported
        // row rather than a subtraction: the mount is the largest cost in the run, and
        // subtracting it would remove an app-specific quantity, not background noise.
        let mountMs: number | null = null;
        let settledMs: number | null = null;
        if (plan.controlKind !== "mountOnly") {
          mountMs = await page.evaluate((c) => {
            const t0 = performance.now();
            window.__BENCH_APP__.s1.mount(c);
            return performance.now() - t0;
          }, cfg);
          // settled() is a labelled diagnostic: it is the one irreducible per-framework
          // asymmetry, so it never paces a measured schedule and never forms a ratio.
          settledMs = await page.evaluate(async () => {
            const t0 = performance.now();
            await window.__BENCH_APP__.settled();
            return performance.now() - t0;
          });

          if (plan.controlKind === "action" || plan.controlKind === "toggleOnly") {
            await page.evaluate(
              ([indices, to]) => {
                for (const i of indices as number[]) {
                  window.__BENCH_APP__.s1.toggle(i, to as "idle" | "ready");
                }
              },
              [actionPlan.warmup, actionPlan.to] as const,
            );
            await page.evaluate(() => window.__BENCH_APP__.settled());
          }
        }

        const actions =
          plan.controlKind === "action" || plan.controlKind === "toggleOnly"
            ? actionPlan.measured.map((index: number) => ({ index, to: actionPlan.to }))
            : [];

        const result = await page.evaluate(
          async (spec) => {
            if (spec.mountInWindow !== null) {
              // Mount inside the measured window for the mountOnly row.
              const started = window.__BENCH_H__.run({
                ...spec.run,
                actions: [],
              });
              window.__BENCH_APP__.s1.mount(spec.mountInWindow);
              return started;
            }
            return window.__BENCH_H__.run(spec.run);
          },
          {
            run: {
              windowMs: WINDOW_MS,
              actions,
              intervalMs: C.S1_ACTION_INTERVAL_MS,
              pacing: plan.pacing,
              // Self-paced means "as soon as the previous action has landed": each action
              // already waits QUIESCENCE_MS for the detector, so that wait IS the idle. Adding
              // the fixed interval on top would put 10 actions past the 3000 ms window and
              // flag every self-paced row WINDOW OVERFLOW, which is the co-primary the
              // overflow rule substitutes ONTO.
              idleMs: 0,
              detector,
              quiescenceMs: C.QUIESCENCE_MS,
              pollTimeoutMs: C.POLL_TIMEOUT_MS,
              discardResult: plan.controlKind === "toggleOnly",
            },
            mountInWindow: plan.controlKind === "mountOnly" ? cfg : null,
          },
        );

        const parity = await page.evaluate(() => {
          const core = window.__BENCH_CORE__;
          const root = window.__BENCH_APP__.mountRoot();
          return {
            counts: core.countNodes(document),
            shapeHash: core.domShapeHash(root),
            wholeDocument: document.getElementsByTagName("*").length,
          };
        });

        const entryBundles = await page.evaluate(() =>
          [...document.querySelectorAll("script[src]")].map(
            (s) => (s as HTMLScriptElement).src.split("/").pop() ?? "",
          ),
        );

        const rowShape = {
          scenario: "s1",
          level: plan.level,
          pacing: plan.pacing,
          controlKind: plan.controlKind,
          subMode,
        };

        appendRow({
          ts: new Date().toISOString(),
          batchId: BATCH_ID,
          app: arm.app.name,
          framework: arm.app.framework,
          variant: arm.app.variant,
          host: arm.app.host,
          noise: NOISE,
          round,
          slot: arm.slot,
          blockSlot: arm.blockSlot,
          replicate: arm.replicate,
          scenario: "s1",
          subMode,
          container: arm.container,
          read: "length",
          direction: plan.direction,
          pacing: plan.pacing,
          consumers: arm.consumers,
          items: arm.items,
          readyFraction: C.S1_READY_FRACTION,
          controlKind: plan.controlKind,
          level: plan.level,
          observerAttached: plan.observerAttached,
          coreMode: CORE_MODE,
          order: "rotation",
          windowMs: WINDOW_MS,
          minify: process.env["BENCH_DIAGNOSTIC"] !== "1",
          server: "preview",
          scope: SCOPE,
          runsPerRound,
          passSet: ["L0", "L1", "L0M"],
          metrics: {
            mountMs,
            settledMs,
            mutationRecordCount: result.mutationRecordCount,
            blocking: result.blocking,
            blockingClipped: result.blockingClipped,
            longestTask: result.longestTask,
            loafBlockingDuration: result.loafBlockingDuration,
            loafCount: result.loafCount,
            actionsCompletedInWindow: result.actionsCompletedInWindow,
            preWindowTaskTail: result.preWindowTaskTail,
            tailWorkAfterWindowMs: result.tailWorkAfterWindowMs,
            actionSequenceMs: result.actionSequenceMs,
          },
          series: { actions: result.actions },
          counters: result.counters,
          domOps: result.domOps,
          windowOverflow: result.windowOverflow,
          domNodes: {
            total: parity.counts.total,
            element: parity.counts.element,
            text: parity.counts.text,
            // List-boundary anchors: an artifact of how each framework represents a list,
            // reported separately exactly as comment counts are, never folded into the total.
            emptyText: parity.counts.emptyText,
            comment: parity.counts.comment,
            wholeDocument: parity.wholeDocument,
          },
          domShapeHash: parity.shapeHash,
          refreshHz: refresh.hz,
          refreshMedianDelta: refresh.medianDelta,
          renderer,
          gpuMode: GPU_MODE,
          executablePath: browser.version(),
          chromiumVersion: browser.version(),
          cpuCount: CPU_COUNT,
          entryBundles,
          supportedEntryTypes: result.supportedEntryTypes,
          violations: result.violations,
          requiredKeys: requiredKeys(rowShape),
          versions: { node: process.version, pnpm: "10.28.0" },
        });

        // Harness invariants only. A framework behaviour must never be convertible into a
        // batch failure, or the benchmark could not report it.
        expect(result.violations, `banned API reached: ${JSON.stringify(result.violations)}`).toEqual([]);
        if (plan.level === "L0") {
          expect(
            Object.keys(result.counters),
            "the L0 time build must execute no counter increment",
          ).toEqual([]);
        }
        if (plan.level === "L1" && plan.controlKind === "action") {
          expect(
            Object.keys(result.counters).length,
            "the L1 count build must produce counters",
          ).toBeGreaterThan(0);
        }
        if (plan.controlKind === "noop") {
          const nonzero = Object.entries(result.counters).filter(([, v]) => v > 0);
          if (nonzero.length > 0) {
            process.stdout.write(
              `[finding] CONTROL-CONTAMINATED ${arm.app.name} ${plan.level}: ${JSON.stringify(nonzero)}\n`,
            );
          }
        }

        await washout(page, client);
      });
    }
  }
}
