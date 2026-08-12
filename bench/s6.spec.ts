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
const CPU_COUNT = cpus().length;

/**
 * S6: imperative library lifecycle. The verdict is by COUNT, so it is independent of CPU load.
 *
 * The requirements' condition is `create === 1 && update === 10`, reported here as
 * `identityPreserved`. `leakedInstances = create - (destroyWhileMounted + destroyAfterUnmount)` is
 * the supplementary probe that separates "recreated cleanly" from "recreated while leaking the
 * previous instance" - and the leaking case is the one that maps to the product bug the
 * requirements cite, where the widget's scroll position or zoom level resets.
 *
 * A failing app is the scenario's RESULT, not a run failure. React StrictMode is off (production
 * build), so no effect is double-invoked.
 */
const apps = presentApps();

for (let round = 0; round < ROUNDS; round++) {
  const ordered: AppEntry[] = apps.length > 0 ? rotate(apps, round) : [];
  for (let slot = 0; slot < ordered.length; slot++) {
    const app = ordered[slot]!;
    for (const controlKind of ["action", "noop"] as const) {
      const label = `r${round} slot${slot} ${app.name} ${controlKind}`;

      test(`S6 ${label}`, async ({ page, browser }) => {
        const client = await page.context().newCDPSession(page);
        await page.addInitScript({ content: INIT_SCRIPT });
        page.on("pageerror", (e) => process.stdout.write(`[pageerror:${app.name}] ${e.message}\n`));

        // L1: the widget lifecycle counters live in the count build.
        await page.goto(
          appUrl(app, "l1", {
            scenario: "s6",
            level: "L1",
            detector: "none",
            countDom: "0",
            observerAttached: "0",
          }),
          { waitUntil: "load" },
        );
        await page.waitForFunction(() => typeof window.__BENCH_APP__ !== "undefined");

        const result = await page.evaluate(
          async ([changes, intervalMs, isAction]) => {
            const H = window.__BENCH_H__;
            const app6 = window.__BENCH_APP__;
            const core = window.__BENCH_CORE__;
            core.resetWidgetState();
            app6.counters.reset();
            app6.s6.mount();
            await app6.settled();
            // Counters are reset AFTER the mount so the mount's own create is excluded and the
            // count is purely about what the ten changes did.
            const afterMount = app6.counters.read();
            const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));
            if (isAction) {
              for (let i = 1; i <= changes; i++) {
                core.markTask();
                app6.s6.bump(i);
                await delay(intervalMs);
              }
            }
            await app6.settled();
            const mounted = app6.counters.read();
            app6.s6.unmount();
            await app6.settled();
            const afterUnmount = app6.counters.read();
            return {
              afterMount,
              mounted,
              afterUnmount,
              mergedActions: core.widgetMergedActions(),
              violations: H.violations.slice(),
            };
          },
          [C.S6_CHANGES, 60, controlKind === "action"] as const,
        );

        const c = result.afterUnmount;
        const create = c["widget.create"] ?? 0;
        const update = c["widget.update"] ?? 0;
        const destroyWhileMounted = c["widget.destroyWhileMounted"] ?? 0;
        const destroyAfterUnmount = c["widget.destroyAfterUnmount"] ?? 0;
        const leakedInstances = create - (destroyWhileMounted + destroyAfterUnmount);
        // The requirement's condition is "create once, update once per change". The update effect
        // also runs on mount, so the changes' own contribution is the total minus the count taken
        // right after mounting; that keeps the comparison against S6_CHANGES exact rather than
        // off by the mount.
        const updateAtMount = result.afterMount["widget.update"] ?? 0;
        const updatesFromChanges = (result.mounted["widget.update"] ?? 0) - updateAtMount;
        const identityPreserved = create === 1 && updatesFromChanges === C.S6_CHANGES;
        const correctness = leakedInstances === 0;
        const coalesced = update < C.S6_CHANGES && result.mergedActions > 0;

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
          scenario: "s6",
          subMode: "widget",
          container: "n/a",
          read: "n/a",
          direction: "n/a",
          pacing: "fixed",
          consumers: 0,
          items: 0,
          readyFraction: 0,
          controlKind,
          level: "L1",
          observerAttached: false,
          coreMode: "inline",
          order: "rotation",
          windowMs: C.WINDOW_MS,
          minify: process.env["BENCH_DIAGNOSTIC"] !== "1",
          server: "preview",
          scope: "headline",
          runsPerRound: ordered.length * 2,
          passSet: ["L1"],
          counters: c,
          metrics: {
            create,
            update,
            updatesFromChanges,
            destroyWhileMounted,
            destroyAfterUnmount,
            leakedInstances,
            mergedActions: result.mergedActions,
          },
          probes: { identityPreserved, correctness, updatesCoalesced: coalesced },
          series: { afterMount: result.afterMount, mounted: result.mounted },
          renderer: "n/a",
          gpuMode: process.env["BENCH_GPU"] ?? "gpu",
          chromiumVersion: browser.version(),
          cpuCount: CPU_COUNT,
          violations: result.violations,
        });

        // Only harness invariants fail. The widget verdict is the scenario's result.
        expect(result.violations, JSON.stringify(result.violations)).toEqual([]);
        if (controlKind === "action") {
          expect(create, "the widget must be created at least once").toBeGreaterThan(0);
        }
        process.stdout.write(
          `[s6] ${app.name} ${controlKind} create=${create} updatesFromChanges=${updatesFromChanges} ` +
            `destroyMounted=${destroyWhileMounted} destroyAfter=${destroyAfterUnmount} ` +
            `leaked=${leakedInstances} identityPreserved=${identityPreserved} ` +
            `correctness=${correctness}\n`,
        );

        await page.goto("about:blank");
        await collectOnly(client);
        await page.waitForTimeout(C.WASHOUT_IDLE_MS);
      });
    }
  }
}
