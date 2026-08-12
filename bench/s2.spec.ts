import { test, expect } from "@playwright/test";
import { cpus } from "node:os";
import { appUrl, presentApps, type AppEntry } from "./apps.js";
import { INIT_SCRIPT } from "./instrument.js";
import { appendRow } from "./jsonl.js";
import { heapSample, collectOnly } from "./heap.js";
import { rotate } from "./order.js";
import C from "../packages/core/src/constants.json" with { type: "json" };

const ROUNDS = Number(process.env["BENCH_ROUNDS"] ?? 5);
const BATCH_ID = process.env["BENCH_BATCH_ID"] ?? `adhoc-${process.pid}`;
const GPU_MODE = process.env["BENCH_GPU"] ?? "gpu";
const CPU_COUNT = cpus().length;

/**
 * `bare` and `nested` carry the requirement's headline traversal of the Float32Array read back
 * out of state. `plain` is a labelled secondary mode: it is the only placement a deep proxy can
 * actually wrap, so it is the only one in which a proxy traversal penalty is testable at all.
 * `sentinel` is the isolation control - the identical put() path storing a tiny value, so the
 * allocations any state update makes are not attributed to the buffer.
 */
const PUT_MODES = [
  { mode: "bare", kind: "f32", nominalBytes: C.S2_F32_LEN * 4, field: "backingStorageSize" },
  { mode: "nested", kind: "f32", nominalBytes: C.S2_F32_LEN * 4, field: "backingStorageSize" },
  { mode: "plain", kind: "plain", nominalBytes: C.S2_PLAIN_LEN * 8, field: "usedSize" },
  { mode: "sentinel", kind: "f32", nominalBytes: 0, field: "backingStorageSize" },
] as const;

const apps = presentApps();

for (let round = 0; round < ROUNDS; round++) {
  const ordered: AppEntry[] = apps.length > 0 ? rotate(apps, round) : [];

  for (let slot = 0; slot < ordered.length; slot++) {
    const app = ordered[slot]!;
    for (const placement of PUT_MODES) {
      const label = `r${round} slot${slot} ${app.name} ${placement.mode}`;

      test(`S2 ${label}`, async ({ page, browser }) => {
        const client = await page.context().newCDPSession(page);
        await page.addInitScript({ content: INIT_SCRIPT });
        page.on("pageerror", (e) => process.stdout.write(`[pageerror:${app.name}] ${e.message}\n`));

        // S2 has no action-to-sentinel latency metric, so it runs L0 and L1 only. Level here is
        // L0: all published times come from the counter-free build.
        const url = appUrl(app, "l0", {
          scenario: "s2",
          level: "L0",
          detector: "none",
          countDom: "0",
          observerAttached: "0",
          mode: placement.mode,
        });
        await page.goto(url, { waitUntil: "load" });
        await page.waitForFunction(() => typeof window.__BENCH_APP__ !== "undefined");

        const renderer = await page.evaluate(() => {
          const canvas = document.createElement("canvas");
          const gl = canvas.getContext("webgl") as WebGLRenderingContext | null;
          if (gl === null) return "no-webgl";
          const ext = gl.getExtension("WEBGL_debug_renderer_info");
          return ext === null ? "no-debug-renderer-info" : String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL));
        });
        if (GPU_MODE === "gpu") {
          expect(/SwiftShader|Software/i.test(renderer), `renderer: ${renderer}`).toBe(false);
        }

        await page.evaluate(() => window.__BENCH_APP__.s2.mount());
        await page.evaluate(() => window.__BENCH_APP__.settled());

        // Heap protocol. usedSize is JS objects only: a Float32Array's backing store lives in
        // backingStorageSize, while a plain Array<number> moves usedSize instead, so the field
        // that carries the signal is chosen per allocation kind.
        const h0 = await heapSample(client);
        await page.evaluate((kind) => window.__BENCH_APP__.s2.allocate(kind), placement.kind);
        const h1 = await heapSample(client);
        await page.evaluate((mode) => window.__BENCH_APP__.s2.put(mode), placement.mode);
        await page.evaluate(() => window.__BENCH_APP__.settled());
        const h2 = await heapSample(client);

        const bufferBytes = h1[placement.field] - h0[placement.field];
        const copyBytes = h2[placement.field] - h1[placement.field];
        const wrapperBytes = h2.usedSize - h1.usedSize;
        // For a plain Array the payload and the wrapper objects both live in usedSize, so the
        // two are the same measurement and must not be added: copy and wrapper are separable
        // only when the payload sits in backingStorageSize.
        const separable = placement.field !== "usedSize";
        const putHeapDelta = separable ? copyBytes + wrapperBytes : wrapperBytes;

        // The wrapping verdict is a table of independent probes, not one identity check.
        // readBack().buffer === raw.buffer is the probe that detects a copy: a copy has a
        // different ArrayBuffer, and identity alone cannot see one.
        const probes = await page.evaluate(() => {
          const core = window.__BENCH_CORE__;
          const app2 = window.__BENCH_APP__.s2;
          return core.probeWrapping(app2.raw(), app2.readBack());
        });

        // Traversal: two byte-identical functions so each reference gets its own inline cache,
        // a discarded warm-up on both, then ABAB interleaving. A single proxied call would
        // otherwise permanently polymorphise the shared arr[i] site and make the published
        // penalty a function of call order.
        //
        // The sentinel control stores a number, so there is nothing to traverse: running the
        // loop over a non-array would produce a meaningless time AND poison the inline cache
        // for the raw baseline that follows it in the same page.
        const traversal = placement.mode === "sentinel"
          ? { a: [], b: [], medA: null as number | null, medB: null as number | null }
          : await page.evaluate(
          ([n, reps, discard]) => {
            const s2 = window.__BENCH_APP__.s2;
            s2.traverse("A", 1000);
            s2.traverse("B", 1000);
            const a: number[] = [];
            const b: number[] = [];
            for (let i = 0; i < reps; i++) {
              let t = performance.now();
              s2.traverse("A", n);
              a.push(performance.now() - t);
              t = performance.now();
              s2.traverse("B", n);
              b.push(performance.now() - t);
            }
            const trim = (xs: number[]) => xs.slice(discard).sort((x, y) => x - y);
            const med = (xs: number[]) =>
              xs.length === 0 ? null : xs[Math.floor(xs.length / 2)]!;
            return { a: trim(a), b: trim(b), medA: med(trim(a)), medB: med(trim(b)) };
          },
          [C.S2_TRAVERSE_N, C.S2_TRAVERSE_REPS, C.S2_TRAVERSE_DISCARD] as const,
        );

        // The raw-vs-raw control: the same two functions over the ORIGINAL reference. It must
        // come out at ~1.0, or the instrument itself is asymmetric and the run fails.
        const rawControl = placement.mode === "sentinel"
          ? { medA: null as number | null, medB: null as number | null }
          : await page.evaluate(
          ([n, reps, discard]) => {
            const core = window.__BENCH_CORE__;
            const raw = window.__BENCH_APP__.s2.raw();
            core.s2Traverse(raw, "A", 1000);
            core.s2Traverse(raw, "B", 1000);
            const a: number[] = [];
            const b: number[] = [];
            for (let i = 0; i < reps; i++) {
              let t = performance.now();
              core.s2Traverse(raw, "A", n);
              a.push(performance.now() - t);
              t = performance.now();
              core.s2Traverse(raw, "B", n);
              b.push(performance.now() - t);
            }
            const med = (xs: number[]) => {
              const s = xs.slice(discard).sort((x, y) => x - y);
              return s.length === 0 ? null : s[Math.floor(s.length / 2)]!;
            };
            return { medA: med(a), medB: med(b) };
          },
          [C.S2_TRAVERSE_N, C.S2_TRAVERSE_REPS, C.S2_TRAVERSE_DISCARD] as const,
        );

        const drawCount = await page.evaluate(() => window.__BENCH_APP__.s2.drawCount());

        const parity = await page.evaluate(() => {
          const core = window.__BENCH_CORE__;
          return {
            counts: core.countNodes(document),
            wholeDocument: document.getElementsByTagName("*").length,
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
          scenario: "s2",
          subMode: `${placement.mode}-${placement.kind}`,
          container: app.variant === "naive" ? "deep" : "escapeHatch",
          read: "n/a",
          direction: "n/a",
          pacing: "fixed",
          consumers: 0,
          items: placement.kind === "f32" ? C.S2_F32_LEN : C.S2_PLAIN_LEN,
          readyFraction: 0,
          controlKind: placement.mode === "sentinel" ? "sentinel" : "action",
          level: "L0",
          observerAttached: false,
          coreMode: "inline",
          order: "rotation",
          windowMs: C.WINDOW_MS,
          minify: process.env["BENCH_DIAGNOSTIC"] !== "1",
          server: "preview",
          scope: "headline",
          runsPerRound: ordered.length * PUT_MODES.length,
          passSet: ["L0", "L1"],
          heap: { h0, h1, h2 },
          derivedBytes: {
            buffer: bufferBytes,
            copy: separable ? copyBytes : null,
            wrapper: wrapperBytes,
            putTotal: putHeapDelta,
            separable,
            field: placement.field,
            nominal: placement.nominalBytes,
            putOverBuffer: bufferBytes === 0 ? null : putHeapDelta / bufferBytes,
          },
          probes,
          metrics: {
            traverseMedianState: traversal.medA,
            traverseMedianStateB: traversal.medB,
            traverseMedianRaw: rawControl.medA,
            traverseRatioStateOverRaw:
              rawControl.medA === null || rawControl.medA === 0 || traversal.medA === null
                ? null
                : traversal.medA / rawControl.medA,
            rawControlRatio:
              rawControl.medA === null || rawControl.medA === 0 || rawControl.medB === null
                ? null
                : rawControl.medB / rawControl.medA,
            drawCount,
          },
          series: { traverseA: traversal.a, traverseB: traversal.b },
          domNodes: {
            total: parity.counts.total,
            element: parity.counts.element,
            text: parity.counts.text,
            emptyText: parity.counts.emptyText,
            comment: parity.counts.comment,
            wholeDocument: parity.wholeDocument,
          },
          renderer,
          gpuMode: GPU_MODE,
          chromiumVersion: browser.version(),
          cpuCount: CPU_COUNT,
          counters: {},
          violations: [],
        });

        // Harness invariants.
        if (placement.mode !== "sentinel") {
          expect(bufferBytes, `allocate must move ${placement.field} by about the nominal size`)
            .toBeGreaterThan(placement.nominalBytes * 0.9);
          expect(drawCount, "a component must read the value and draw it").toBeGreaterThan(0);
        }
        const ratio = rawControl.medA !== null && rawControl.medA !== 0 && rawControl.medB !== null
          ? rawControl.medB / rawControl.medA
          : 1;
        expect(
          Math.abs(Math.log(ratio)) < 0.35,
          `raw-vs-raw traversal control must be about 1.0, got ${ratio.toFixed(3)}`,
        ).toBe(true);

        await page.goto("about:blank");
        await collectOnly(client);
        await page.waitForTimeout(C.WASHOUT_IDLE_MS);
      });
    }
  }
}
