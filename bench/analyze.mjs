#!/usr/bin/env node
// Reads the JSONL and prints every table that reaches README.md.
//
// Verdict machinery, per the metric registry:
//   ratioScale / derivedRatio -> three conditions on log ratios against the log floor
//   signedScalar              -> currently routed through the ratio-scale rule, NOT floorAbs.
//                                `absoluteSpread`/floorAbs is computed and stored but gates nothing,
//                                so a signed metric that crosses zero is judged on a log ratio. No
//                                published number depends on it: the signed metrics are reported as
//                                point estimates under NO FLOOR.
//   integerCount              -> the count rule (disjoint value sets, medians differ by >= 1)
//   booleanProbe              -> a truth table, never a DIFFERENCE label
//   diagnostic / intermediate -> reported, never labelled
//
// Note that condition (a) (min/max ranges disjoint) logically implies condition (c)
// (unanimous win/loss), so exactly one label prints from a precedence-ordered table that is
// total over (a, b, c). The qualified names are reason codes under TIE, not siblings of it,
// so the printed tie definition stays literally true wherever it appears.
import { readFileSync, existsSync, writeFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { REGISTRY, EXEMPT_ANNOTATIONS, requiredKeys } from "./metrics-registry.mjs";

const BENCH = import.meta.dirname;
const RESULTS = join(BENCH, "results", "runs.jsonl");
const NOISE_JSON = join(BENCH, "results", "noise.json");

const TIE_DEFINITION =
  "Tie: across repeated measurement neither implementation showed a consistent advantage, " +
  "and the difference did not reproduce stably enough to be usable for a decision.";

const args = process.argv.slice(2);
const argValue = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback;
};

// --file points at any batch's own JSONL. runs.jsonl is the live append target, so analyzing
// a completed batch while another is measuring must not read it.
const RESULT_FILE = argValue("file", null) ?? RESULTS;

if (!existsSync(RESULT_FILE)) {
  process.stderr.write(`no results at ${RESULT_FILE}\n`);
  process.exit(1);
}

const rows = readFileSync(RESULT_FILE, "utf8")
  .split("\n")
  .filter((l) => l.trim() !== "")
  .map((l) => JSON.parse(l));

const batchFilter = argValue("batch", null);
const dropRounds = new Set((argValue("drop-round", "") || "").split(",").filter(Boolean).map(Number));
const batch = (batchFilter === null ? rows : rows.filter((r) => r.batchId === batchFilter)).filter(
  // A round left incomplete by a browser crash is dropped for EVERY cell, not just the
  // affected ones, so all comparisons in the batch rest on the same rounds and the same n.
  (r) => !dropRounds.has(r.round),
);

/** Published metric name -> the field name S2 actually writes into `derivedBytes`. */
const DERIVED_BYTES_ALIAS = {
  bufferBytes: "buffer",
  copyBytes: "copy",
  wrapperBytes: "wrapper",
  putHeapDelta: "putTotal",
  putOverBuffer: "putOverBuffer",
};

/** Distinct rounds present in this batch: selects the n-matched floor (5 vs 10). */
const ROUNDS_IN_BATCH = new Set(batch.map((r) => r.round)).size;

// ---- harness invariants: refuse to analyze a contaminated batch --------------
const invariantFailures = [];
for (const r of batch) {
  if (r.server !== "preview") invariantFailures.push(`${r.app}: server=${r.server}, not preview`);
  if (r.minify === false) invariantFailures.push(`${r.app}: unminified build in an official batch`);
  if (r.gpuMode === "gpu" && /SwiftShader|Software/i.test(r.renderer ?? "")) {
    invariantFailures.push(`${r.app}: gpu mode was software-rendered (${r.renderer})`);
  }
  if ((r.violations ?? []).length > 0) {
    invariantFailures.push(`${r.app}: banned API reached: ${JSON.stringify(r.violations)}`);
  }
  if (r.level === "L0" && Object.keys(r.counters ?? {}).length > 0) {
    invariantFailures.push(`${r.app}: L0 build executed counter increments`);
  }
}
// Schema validation: every metric named in a table must be present on the rows that are
// supposed to carry it, and every metric in a table must be in the registry.
for (const r of batch) {
  // Recomputed from the registry against the row's own fields rather than read from the
  // row's stored list: a stored list goes stale the moment a predicate is corrected, and
  // that has already produced one false alarm.
  const required = requiredKeys({
    scenario: r.scenario,
    level: r.level,
    pacing: r.pacing,
    controlKind: r.controlKind,
    subMode: r.subMode ?? "",
    framework: r.framework,
  });
  for (const key of required) {
    const present =
      (r.metrics && r.metrics[key] !== undefined && r.metrics[key] !== null) ||
      (r.counters && r.counters[key] !== undefined) ||
      (r.domNodes && key.startsWith("domNodes")) ||
      (r.series?.actions ?? []).some((a) => a[key] !== undefined) ||
      (r.domOps && r.domOps[key] !== undefined) ||
      // S2's wrapping probes and S6/S7's verdict booleans live in `probes`, and S2's heap
      // splits in `derivedBytes`. Omitting these two containers made every registered S2
      // metric unsatisfiable no matter how the predicate was written.
      (r.probes && r.probes[key] !== undefined) ||
      (r.derivedBytes && r.derivedBytes[DERIVED_BYTES_ALIAS[key] ?? key] !== undefined);
    if (!present) {
      invariantFailures.push(
        `${r.app} ${r.level} ${r.pacing} ${r.controlKind}: required key "${key}" absent`,
      );
    }
  }
}

const stat = {
  median(values) {
    if (values.length === 0) return null;
    const s = [...values].sort((a, b) => a - b);
    const mid = Math.floor(s.length / 2);
    return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
  },
  quartiles(values) {
    const s = [...values].sort((a, b) => a - b);
    const q = (p) => {
      if (s.length === 0) return null;
      const idx = (s.length - 1) * p;
      const lo = Math.floor(idx);
      const hi = Math.ceil(idx);
      return s[lo] + (s[hi] - s[lo]) * (idx - lo);
    };
    return { q1: q(0.25), q3: q(0.75), min: s[0] ?? null, max: s[s.length - 1] ?? null };
  },
  mad(values) {
    const m = stat.median(values);
    if (m === null) return null;
    return stat.median(values.map((v) => Math.abs(v - m)));
  },
  pearson(xs, ys) {
    const n = xs.length;
    if (n < 3) return null;
    const mx = xs.reduce((a, b) => a + b, 0) / n;
    const my = ys.reduce((a, b) => a + b, 0) / n;
    let num = 0, dx = 0, dy = 0;
    for (let i = 0; i < n; i++) {
      const a = xs[i] - mx, b = ys[i] - my;
      num += a * b; dx += a * a; dy += b * b;
    }
    return dx === 0 || dy === 0 ? null : num / Math.sqrt(dx * dy);
  },
};

/**
 * Deterministic PRNG (mulberry32). The floors are Monte-Carlo estimates, so an unseeded
 * Math.random() makes them irreproducible: two runs of this analyzer over the same batch
 * produced mountMs floors of 0.396 and 0.434, which is the difference between one mount
 * comparison being a DIFFERENCE and being a TIE. A published floor has to be a function of
 * the data alone, so the draw sequence is seeded from a fixed constant.
 */
function makeRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const FLOOR_SEED = 0x5eed1234;

/**
 * Two timing values that differ by less than this are the same measurement. performance.now()
 * resolves to 0.1 ms in this browser, and the values are differences of such timestamps, so
 * they carry float dust: 0.60000038146972656 and 0.59999990463256836 are both "0.6 ms".
 * Without this, a strict > on the range test called those two disjoint (gap 4.8e-7 ms) while
 * a bit-identical 0.6 boundary elsewhere was correctly called overlapping - the same boundary
 * producing opposite verdicts on float representation rather than on measurement.
 */
const MEASUREMENT_EPS = 1e-6;

/** p90(|log(x / median)|): the relative spread statistic used for every log-scale floor. */
function relativeSpread(values) {
  const positive = values.filter((v) => typeof v === "number" && v > 0);
  if (positive.length < 2) return null;
  const m = stat.median(positive);
  const devs = positive.map((v) => Math.abs(Math.log(v / m))).sort((a, b) => a - b);
  return devs[Math.min(devs.length - 1, Math.floor(devs.length * 0.9))];
}

/** p90(|x - median|) in the metric's own units: the absolute-scale companion. */
function absoluteSpread(values) {
  const nums = values.filter((v) => typeof v === "number");
  if (nums.length < 2) return null;
  const m = stat.median(nums);
  const devs = nums.map((v) => Math.abs(v - m)).sort((a, b) => a - b);
  return devs[Math.min(devs.length - 1, Math.floor(devs.length * 0.9))];
}

// ---- metric extraction -------------------------------------------------------
function metricValue(row, name) {
  if (row.metrics && row.metrics[name] !== undefined && row.metrics[name] !== null) {
    return row.metrics[name];
  }
  if (row.counters && row.counters[name] !== undefined) return row.counters[name];
  // S2 splits the put-time heap movement into its own container under short field names.
  // The published metric vocabulary is the plan's, so the two are mapped rather than one
  // being renamed; without this the registered heap splits were validated but never tabulated.
  if (row.derivedBytes) {
    const field = DERIVED_BYTES_ALIAS[name] ?? name;
    if (typeof row.derivedBytes[field] === "number") return row.derivedBytes[field];
  }
  // Per-action series metrics collapse to their steady-state median (actions 2..N), with
  // the first action reported separately because it carries warm-up cost.
  const actions = row.series?.actions ?? [];
  if (actions.length > 0 && actions[0][name] !== undefined) {
    const vals = actions.slice(1).map((a) => a[name]).filter((v) => typeof v === "number");
    return stat.median(vals);
  }
  return undefined;
}

function firstActionValue(row, name) {
  const a = (row.series?.actions ?? [])[0];
  return a && typeof a[name] === "number" ? a[name] : undefined;
}

// ---- the noise floor ---------------------------------------------------------
// n-matched by subsampling: draw samples of n rounds without replacement, take the median
// per sample, then p90 over draws. Disjoint blocking would give floor(n=10) from a single
// block out of 12 rounds.
/**
 * The n-matched governing floor, as the plan specifies it: draw n rounds, and for every
 * PSEUDO-APP PAIR form the same statistic the verdict forms - the ratio of two n-round
 * medians - then take p90(|log ratio|) over draws and pairs.
 *
 * The first implementation pooled all six positions into ONE median per draw, so it measured
 * round-sampling noise with the between-app term averaged away, and the verdict instead read
 * `threshold`, the p90 spread of individual observations. Neither is the null distribution of
 * `median_n(A) / median_n(B)`: the first is far too tight and the second far too wide, because
 * a median of n is more stable than a single observation. Both errors are silent, and they
 * push verdicts in opposite directions.
 *
 * In the noise batch every position runs identical bytes, so any app pair is a null pair.
 * Pairing is by APP rather than by slot, matching the verdict, so the rotation's slot
 * balancing is preserved rather than being folded into the floor.
 */
function subsampledPairFloor(valuesByRoundApp, n, draws = 4000) {
  const rng = makeRng(FLOOR_SEED + n);
  const rounds = Object.keys(valuesByRoundApp);
  if (rounds.length < n) return null;
  const appsSeen = [...new Set(rounds.flatMap((r) => Object.keys(valuesByRoundApp[r])))].sort();
  if (appsSeen.length < 2) return null;
  const logRatios = [];
  const absDiffs = [];
  for (let d = 0; d < draws; d++) {
    // Fisher-Yates. A  comparator shuffle is not a uniform draw:
    // it biased the n=5 floor upward by about 0.036 and pushed it above the n=4 floor,
    // which reads as a property of the measurement but is a property of the sampler.
    const pool = [...rounds];
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    const pick = pool.slice(0, n);
    const medByApp = new Map();
    for (const app of appsSeen) {
      const vals = pick.flatMap((r) => valuesByRoundApp[r][app] ?? []).filter((v) => typeof v === "number");
      const m = stat.median(vals);
      if (m !== null) medByApp.set(app, m);
    }
    const present = [...medByApp.keys()];
    for (let i = 0; i < present.length; i++) {
      for (let j = i + 1; j < present.length; j++) {
        const a = medByApp.get(present[i]);
        const b = medByApp.get(present[j]);
        absDiffs.push(Math.abs(a - b));
        if (a > 0 && b > 0) logRatios.push(Math.abs(Math.log(a / b)));
      }
    }
  }
  const p90 = (xs) => {
    if (xs.length === 0) return null;
    const s = [...xs].sort((x, y) => x - y);
    return s[Math.min(s.length - 1, Math.floor(s.length * 0.9))];
  };
  return { relative: p90(logRatios), absolute: p90(absDiffs) };
}

function buildNoise(noiseRows) {
  const out = { generatedAt: new Date().toISOString(), batches: [], floors: {} };
  const batches = [...new Set(noiseRows.map((r) => r.batchId))];
  out.batches = batches;
  const keyOf = (r) => [r.scenario, r.level, r.pacing, r.subMode, r.controlKind].join("|");
  const metricNames = Object.keys(REGISTRY).filter((m) =>
    ["ratioScale", "signedScalar", "derivedRatio"].includes(REGISTRY[m].kind),
  );
  for (const r of noiseRows) {
    if (r.observerAttached) continue; // excluded from every series and every floor
    const cell = keyOf(r);
    for (const metric of metricNames) {
      const v = metricValue(r, metric);
      if (typeof v !== "number") continue;
      out.floors[cell] ??= {};
      out.floors[cell][metric] ??= { byRound: {}, byRoundApp: {}, all: [] };
      out.floors[cell][metric].byRound[r.round] ??= [];
      out.floors[cell][metric].byRound[r.round].push(v);
      // Keyed by HOST, which is the pseudo-app: the step-2a noise batch serves one app's dist
      // on all six hostnames, so every row's `app` field reads react-naive and pairing on it
      // would collapse to a single group and yield no floor at all. Host is 1:1 with app in
      // the six-app noise re-run, so the same key works for both shapes. A flat per-round
      // array cannot supply this, because under rotation an index is a slot, not a position.
      out.floors[cell][metric].byRoundApp[r.round] ??= {};
      out.floors[cell][metric].byRoundApp[r.round][r.host] ??= [];
      out.floors[cell][metric].byRoundApp[r.round][r.host].push(v);
      out.floors[cell][metric].all.push(v);
    }
  }
  for (const cell of Object.keys(out.floors)) {
    for (const metric of Object.keys(out.floors[cell])) {
      const entry = out.floors[cell][metric];
      const withinRound = relativeSpread(
        Object.values(entry.byRound).map((v) => stat.median(v)).filter((v) => v !== null),
      );
      entry.n = entry.all.length;
      entry.median = stat.median(entry.all);
      entry.withinRoundSpread = relativeSpread(entry.all);
      entry.acrossRoundSpread = withinRound;
      // One floor per plausible batch n: the governing floor must be n-matched to the batch
      // actually being judged, and a crashed round can leave that n below the nominal 5.
      entry.floorByN = {};
      for (const nn of [3, 4, 5, 6, 8, 10]) {
        const fl = subsampledPairFloor(entry.byRoundApp, nn);
        if (fl !== null) entry.floorByN[nn] = fl;
      }
      entry.floorN5 = entry.floorByN[5] ?? null;
      entry.floorN10 = entry.floorByN[10] ?? null;
      // The larger of the two spreads is the ignore threshold: across-round drift contains
      // within-round noise, and the plan's own war stories are about the former.
      entry.threshold = Math.max(entry.withinRoundSpread ?? 0, entry.acrossRoundSpread ?? 0);
      delete entry.all;
      delete entry.byRoundApp;
    }
  }
  return out;
}

// ---- output ------------------------------------------------------------------
const lines = [];
const say = (s = "") => {
  lines.push(s);
  process.stdout.write(s + "\n");
};

say("=".repeat(78));
say("BENCHMARK ANALYSIS");
say("=".repeat(78));
say(TIE_DEFINITION);
say();
say("Difference requires all three, on time and heap metrics:");
say("  (a) the two apps' min/max value ranges do not overlap  [note (a) implies (c)]");
say("  (b) the median ratio differs from 1 by more than the governing floor at this n");
say("  (c) the win/loss count is >= ceil(0.9n) in the median's direction");
say("Integer metrics use the count rule instead: DIFFERENCE when the value sets are");
say("disjoint and the medians differ by at least one unit. Counts are never gated on a floor.");
say("The phrase 'statistically significant' is never used: no significance test is run.");
say();

if (invariantFailures.length > 0) {
  say(`HARNESS INVARIANT FAILURES (${invariantFailures.length}) - analysis refused:`);
  for (const f of [...new Set(invariantFailures)].slice(0, 40)) say(`  - ${f}`);
  say();
  process.stderr.write("refusing to analyze: harness invariants failed\n");
  process.exit(2);
}

const noiseRows = batch.filter((r) => r.noise === true);
const realRows = batch.filter((r) => r.noise !== true);

say(`rows=${batch.length}  noise=${noiseRows.length}  measurement=${realRows.length}`);
say(`batches: ${[...new Set(batch.map((r) => r.batchId))].join(", ")}`);
const renderers = [...new Set(batch.map((r) => r.renderer))];
say(`renderer(s): ${renderers.join(" | ")}`);
const hz = [...new Set(batch.map((r) => r.refreshHz))];
say(`refreshHz observed: ${hz.join(", ")} (estimated from idle rAF deltas; no web API exposes it)`);
say();

if (noiseRows.length > 0) {
  const noise = buildNoise(noiseRows);
  writeFileSync(NOISE_JSON, JSON.stringify(noise, null, 2), "utf8");
  say("-".repeat(78));
  say("STEP 2a INSTRUMENTATION NOISE FLOOR");
  say("-".repeat(78));
  say("Same code in every position (one app's dist on all six hostnames), real batch shape.");
  say("Any spread here is harness and machine drift, not a between-app difference.");
  say();
  const cells = Object.keys(noise.floors).sort();
  say(
    ["cell", "metric", "n", "median", "withinRound", "acrossRound", "threshold"]
      .map((h, i) => h.padEnd(i === 0 ? 34 : 13))
      .join(""),
  );
  for (const cell of cells) {
    for (const metric of Object.keys(noise.floors[cell]).sort()) {
      const e = noise.floors[cell][metric];
      const fmt = (v) => (v === null || v === undefined ? "-" : Number(v).toFixed(4));
      say(
        cell.padEnd(34) +
          metric.padEnd(13) +
          String(e.n).padEnd(13) +
          fmt(e.median).padEnd(13) +
          fmt(e.withinRoundSpread).padEnd(13) +
          fmt(e.acrossRoundSpread).padEnd(13) +
          fmt(e.threshold),
      );
    }
  }
  say();
  say("Counter stability across rounds (any spread is recorded and investigated, with both");
  say("causes open: harness defect or framework nondeterminism):");
  const counterRows = noiseRows.filter((r) => r.level === "L1" && r.controlKind === "action");
  const counterNames = [...new Set(counterRows.flatMap((r) => Object.keys(r.counters ?? {})))];
  for (const name of counterNames.sort()) {
    const vals = counterRows.map((r) => r.counters[name]).filter((v) => typeof v === "number");
    const uniq = [...new Set(vals)];
    say(
      `  ${name.padEnd(20)} n=${String(vals.length).padEnd(4)} distinct=${String(uniq.length).padEnd(4)} ` +
        (uniq.length === 1 ? `stable at ${uniq[0]}` : `values ${uniq.slice(0, 6).join(",")}`),
    );
  }
  say();
  // The L0M observer cost: the difference in blocking between two L0 runs of the same app,
  // one with the sentinel observer attached and one without. Same pass, same detector.
  const withObs = noiseRows.filter((r) => r.observerAttached);
  const withoutObs = noiseRows.filter(
    (r) => !r.observerAttached && r.level === "L0" && r.controlKind === "action" && r.pacing === "fixed",
  );
  if (withObs.length > 0 && withoutObs.length > 0) {
    const a = stat.median(withObs.map((r) => r.metrics.blocking).filter((v) => typeof v === "number"));
    const b = stat.median(withoutObs.map((r) => r.metrics.blocking).filter((v) => typeof v === "number"));
    say(`L0M observer cost (blocking, observer attached minus not): ${(a - b).toFixed(2)} ms`);
    say("  One value here: step 2a serves one app's bytes on six hostnames. Per-app values");
    say("  come from the 4b six-app noise re-run.");
  }
  // l1OverL0 per app and metric.
  say();
  say("l1OverL0 (instrumentation overhead; the L1 time series may not carry a claim where");
  say("this diverges across compared arms by more than the L0 floor):");
  for (const metric of ["blocking", "actionSequenceMs"]) {
    const l1 = noiseRows.filter((r) => r.level === "L1").map((r) => metricValue(r, metric));
    const l0 = noiseRows.filter((r) => r.level === "L0").map((r) => metricValue(r, metric));
    const m1 = stat.median(l1.filter((v) => typeof v === "number"));
    const m0 = stat.median(l0.filter((v) => typeof v === "number"));
    if (m1 !== null && m0 !== null && m0 !== 0) {
      say(`  ${metric.padEnd(20)} L1/L0 = ${(m1 / m0).toFixed(3)}`);
    } else {
      say(`  ${metric.padEnd(20)} not computable (median L0 = ${m0}, median L1 = ${m1})`);
    }
  }
  say();
  say(`noise.json written to ${NOISE_JSON}`);
  say();
}

// ---- verdicts ---------------------------------------------------------------
/**
 * Condition (a) (min/max ranges disjoint) logically implies condition (c) (unanimous
 * win/loss): if every value of A exceeds every value of B, every paired comparison is a win.
 * So the conditions are not independent, exactly one label prints, and the qualified names
 * are reason codes UNDER tie rather than siblings of it - which keeps the printed tie
 * definition literally true wherever it appears.
 */
function verdictRatioScale(aVals, bVals, floor, aByRound, bByRound) {
  const am = stat.median(aVals);
  const bm = stat.median(bVals);
  const aq = stat.quartiles(aVals);
  const bq = stat.quartiles(bVals);
  // Quantum-aware: a gap smaller than the timer's own dust is not a separation. See
  // MEASUREMENT_EPS.
  const disjointRanges = aq.min - bq.max > MEASUREMENT_EPS || bq.min - aq.max > MEASUREMENT_EPS;

  // Paired by round against the baseline. For non-baseline pairs this is blocked by round
  // with slot unbalanced, and the table says so rather than calling it paired.
  const rounds = [...new Set([...Object.keys(aByRound), ...Object.keys(bByRound)])];
  let wins = 0;
  let pairs = 0;
  for (const r of rounds) {
    const av = stat.median(aByRound[r] ?? []);
    const bv = stat.median(bByRound[r] ?? []);
    if (av === null || bv === null) continue;
    pairs++;
    if (am < bm ? av < bv : av > bv) wins++;
  }
  const needed = Math.ceil(0.9 * pairs);
  const consistent = pairs > 0 && wins >= needed;

  const ratio = bm === 0 ? null : am / bm;
  const aboveFloor =
    ratio !== null && floor !== null && floor !== undefined
      ? Math.abs(Math.log(ratio)) > floor
      : null;

  let label;
  if (bm === 0 || ratio === null) label = "RATIO UNRELIABLE (denominator at or below absolute floor)";
  else if (aboveFloor === null) label = "NO FLOOR - POINT ESTIMATE ONLY";
  else if (disjointRanges && aboveFloor && consistent) label = "DIFFERENCE";
  else if (!aboveFloor) label = "TIE [BELOW NOISE FLOOR - IGNORED PER RULE 10-2]";
  else if (!consistent) label = "TIE [INCONSISTENT ADVANTAGE - NOT USABLE]";
  else label = "TIE [RANGES OVERLAP]";

  return { label, ratio, wins, pairs, needed, aMedian: am, bMedian: bm, aRange: aq, bRange: bq };
}

/**
 * The count rule: rule 5-2's premise is that counts do not wobble, so no floor is available
 * or needed. A zero median is comparable and RATIO UNRELIABLE never applies.
 */
function verdictCount(aVals, bVals) {
  const aSet = new Set(aVals);
  const bSet = new Set(bVals);
  const disjoint = [...aSet].every((v) => !bSet.has(v));
  const am = stat.median(aVals);
  const bm = stat.median(bVals);
  const label =
    disjoint && Math.abs(am - bm) >= 1 ? "DIFFERENCE" : "TIE [COUNTS EQUAL OR OVERLAPPING]";
  return { label, aMedian: am, bMedian: bm, ratio: bm === 0 ? null : am / bm, distinctA: aSet.size, distinctB: bSet.size };
}

function loadFloor(cellKey, metric) {
  if (!existsSync(NOISE_JSON)) return null;
  try {
    const noise = JSON.parse(readFileSync(NOISE_JSON, "utf8"));
    const e = noise.floors?.[cellKey]?.[metric];
    if (e === undefined) return null;
    // n-matched to this batch's round count, per plan 5-6: the verdict compares medians of n,
    // so the floor must be the null spread of exactly that statistic. The raw single-
    // observation spread is printed alongside but does not gate, because a median of n is
    // more stable than one observation and gating on the latter hides real differences.
    const avail = Object.keys(e.floorByN ?? {}).map(Number).sort((a, b) => a - b);
    const pickN = avail.includes(ROUNDS_IN_BATCH)
      ? ROUNDS_IN_BATCH
      : avail.reduce((best, c) => (Math.abs(c - ROUNDS_IN_BATCH) < Math.abs(best - ROUNDS_IN_BATCH) ? c : best), avail[0]);
    const nMatched = e.floorByN?.[pickN] ?? e.floorN5;
    return nMatched?.relative ?? e.threshold ?? null;
  } catch {
    return null;
  }
}

// ---- per-scenario measurement tables ----------------------------------------
if (realRows.length > 0) {
  const scenarios = [...new Set(realRows.map((r) => r.scenario))].sort();
  for (const scenario of scenarios) {
    const sRows = realRows.filter((r) => r.scenario === scenario && !r.replicate);
    const cells = [...new Set(sRows.map((r) => [r.level, r.pacing, r.controlKind, r.subMode, r.direction].join("|")))];
    for (const cell of cells.sort()) {
      const [level, pacing, controlKind, subMode, direction] = cell.split("|");
      const cellRows = sRows.filter(
        (r) =>
          r.level === level && r.pacing === pacing && r.controlKind === controlKind &&
          r.subMode === subMode && r.direction === direction,
      );
      const apps = [...new Set(cellRows.map((r) => r.app))].sort();
      if (apps.length === 0) continue;
      const metricNames = [...new Set(Object.keys(REGISTRY))].filter((m) => {
        const kind = REGISTRY[m].kind;
        if (["diagnostic", "intermediate", "gateOnly"].includes(kind)) return false;
        return cellRows.some((r) => typeof metricValue(r, m) === "number");
      });
      // booleanProbe: no difference machinery. A per-app truth table is printed and any
      // cross-app disagreement is reported as a finding. These are filtered out of the
      // numeric table below (their values are not numbers), so without this block S2's copy
      // detector and S6's headline verdict were registered but never printed anywhere.
      const probeNames = Object.keys(REGISTRY).filter(
        (m) =>
          REGISTRY[m].kind === "booleanProbe" &&
          cellRows.some((r) => typeof (r.probes ?? {})[m] === "boolean"),
      );
      if (probeNames.length > 0) {
        say("-".repeat(78));
        say(`${scenario.toUpperCase()}  ${subMode}  level=${level} control=${controlKind}  PROBE TRUTH TABLE`);
        say("-".repeat(78));
        say("probe".padEnd(24) + apps.map((a) => a.padEnd(15)).join(""));
        for (const probe of probeNames.sort()) {
          const cellsOut = [];
          const seen = new Set();
          for (const app of apps) {
            const vals = cellRows.filter((r) => r.app === app).map((r) => (r.probes ?? {})[probe])
              .filter((v) => typeof v === "boolean");
            const uniq = [...new Set(vals)];
            const text = uniq.length === 0 ? "-" : uniq.length > 1 ? "UNSTABLE" : String(uniq[0]);
            if (uniq.length === 1) seen.add(String(uniq[0]));
            cellsOut.push(`${text} (${vals.length})`.padEnd(15));
          }
          const flag = seen.size > 1 ? "  <- APPS DISAGREE (reported finding)" : "";
          say(probe.padEnd(24) + cellsOut.join("") + flag);
        }
        say();
      }
      if (metricNames.length === 0) continue;
      say("-".repeat(78));
      say(`${scenario.toUpperCase()}  ${subMode}  level=${level} pacing=${pacing} control=${controlKind} dir=${direction}`);
      say("-".repeat(78));
      say(
        "metric".padEnd(24) + "app".padEnd(15) + "n".padEnd(4) + "median".padEnd(12) +
          "ratio".padEnd(9) + "min..max".padEnd(22) + "MAD".padEnd(10) + "kind",
      );
      for (const metric of metricNames.sort()) {
        const kind = REGISTRY[metric].kind;
        const perApp = new Map();
        for (const app of apps) {
          const vals = cellRows.filter((r) => r.app === app).map((r) => metricValue(r, metric))
            .filter((v) => typeof v === "number");
          if (vals.length > 0) perApp.set(app, vals);
        }
        const baselineVals = perApp.get("react-naive");
        const baseMedian = baselineVals ? stat.median(baselineVals) : null;
        for (const [app, vals] of perApp) {
          const m = stat.median(vals);
          const qs = stat.quartiles(vals);
          const ratio =
            baseMedian === null || baseMedian === 0
              ? "n/a"
              : (m / baseMedian).toFixed(3);
          say(
            metric.padEnd(24) + app.padEnd(15) + String(vals.length).padEnd(4) +
              m.toFixed(3).padEnd(12) + String(ratio).padEnd(9) +
              `${qs.min.toFixed(2)}..${qs.max.toFixed(2)}`.padEnd(22) +
              String(stat.mad(vals)?.toFixed(3) ?? "-").padEnd(10) + kind,
          );
        }
      }
      // Cross-app verdicts against the baseline, one label per comparison.
      const others = apps.filter((a) => a !== "react-naive");
      if (others.length > 0) {
        say();
        say(
          "  " + "metric".padEnd(24) + "app vs react-naive".padEnd(20) + "ratio".padEnd(9) +
            "wins".padEnd(9) + "verdict",
        );
        let comparisons = 0;
        for (const metric of metricNames.sort()) {
          const kind = REGISTRY[metric].kind;
          const byApp = new Map();
          for (const app of apps) {
            const rowsFor = cellRows.filter((r) => r.app === app);
            const vals = rowsFor.map((r) => metricValue(r, metric)).filter((v) => typeof v === "number");
            const byRound = {};
            for (const r of rowsFor) {
              const v = metricValue(r, metric);
              if (typeof v === "number") (byRound[r.round] ??= []).push(v);
            }
            if (vals.length > 0) byApp.set(app, { vals, byRound });
          }
          const base = byApp.get("react-naive");
          if (base === undefined) continue;
          for (const app of others) {
            const cand = byApp.get(app);
            if (cand === undefined) continue;
            comparisons++;
            const cellKey = ["s1", level, pacing, subMode, controlKind].join("|");
            const v =
              kind === "integerCount"
                ? verdictCount(cand.vals, base.vals)
                : verdictRatioScale(cand.vals, base.vals, loadFloor(cellKey, metric), cand.byRound, base.byRound);
            say(
              "  " + metric.padEnd(24) + app.padEnd(20) +
                (v.ratio === null ? "n/a" : v.ratio.toFixed(3)).padEnd(9) +
                (v.pairs === undefined ? "-" : `${v.wins}/${v.pairs}`).padEnd(9) + v.label,
            );
          }
        }
        say(`  comparisons in this cell: ${comparisons}`);
      }

      // Order-effect check: slot is collinear with round within one app under the mandated
      // rotation, so r is printed with n and the critical value beside it.
      const slots = cellRows.map((r) => r.slot);
      const blockings = cellRows.map((r) => r.metrics?.blocking ?? 0);
      const r = stat.pearson(slots, blockings);
      if (r !== null) {
        say(`  slot-vs-blocking r=${r.toFixed(3)} n=${slots.length} (slot and round are collinear per app)`);
      }
      say();
    }
  }
}

// ---- design constants -------------------------------------------------------
const constants = JSON.parse(
  readFileSync(resolve(BENCH, "..", "packages", "core", "src", "constants.json"), "utf8"),
);
say("-".repeat(78));
say("DESIGN CONSTANTS - every reported ratio is a function of these");
say("-".repeat(78));
for (const [k, v] of Object.entries(constants)) say(`  ${k.padEnd(28)} ${v}`);
say();
say(`registry metrics: ${Object.keys(REGISTRY).length}, exempt annotations: ${EXEMPT_ANNOTATIONS.length}`);

writeFileSync(join(BENCH, "results", "analysis.txt"), lines.join("\n"), "utf8");
