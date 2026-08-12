// The metric registry: ONE runtime source, imported by both the TypeScript specs (through
// metrics.ts) and the Node analyzer. Duplicating it would let the two drift, and the
// analyzer's registry check is what guarantees no metric is unroutable.
//
// Every published metric declares a `kind`, and each kind has exactly one verdict rule, so
// the mapping is total by construction rather than by enumeration. Each entry also declares
// `producedOn`, a predicate over the row's shape: a key must be present exactly when the
// predicate is true and ABSENT when it is false. A global (level, pacing, controlKind) tuple
// was not expressive enough - availability is a per-metric capability question, and a tuple
// forced sentinel-derived keys onto scenarios that have no sentinel.
//
// EVERY PREDICATE IS SCENARIO-SCOPED. The first revision scoped only the sentinel-derived
// keys and left `blocking`, `mountMs`, `settledMs`, `actionsCompletedInWindow` and the rest
// as `() => true`, which are S1's row shape. The consequence was not cosmetic: no S2-S7
// batch could pass schema validation, so the analyzer refused every one of them and those
// scenarios' numbers were read from spec stdout instead - never validated, never tabulated,
// never subjected to a verdict rule. A metric a scenario cannot produce must be declared
// absent there, or the check that guarantees completeness instead guarantees refusal.
//
// Convention, stated once: a key is ABSENT when the row's pass or control kind cannot
// produce it, and null only when the metric was attempted and yielded no value (the polling
// timeout).

const SENTINEL_SCENARIOS = new Set(["s1", "s3", "s4"]);
const isAction = (r) => r.controlKind === "action" || r.controlKind === "toggleOnly";
/**
 * Rows that drive the harness sentinel and therefore carry the latency co-primaries. S1 is
 * the only scenario whose spec installs the detector; S3 and S4 type and toggle through
 * their own drivers and measure a whole-sequence span instead, which is stated wherever
 * their latency is reported.
 */
const writesSentinel = (r) => r.scenario === "s1" && r.controlKind === "action";
/**
 * The toggle-only control runs the mandated core toggle and discards the result WITHOUT
 * notifying the framework, so no derivation runs and no consumer updates: those counters are
 * absent there by construction, not missing.
 */
const notifiesFramework = (r) => r.controlKind === "action";
/**
 * Only React has per-update component re-execution. Solid and Svelte component bodies run
 * exactly once, so there is nothing to count and the metric is printed
 * "N/A (no per-update component re-execution)" rather than 0 - a 0 would invite the reader to
 * conclude those frameworks did no work.
 */
const hasComponentRenders = (r) => r.framework === "react";

/** Scenario-scoping helper: `on(["s1","s3"], pred)` reads as the capability it encodes. */
const on =
  (scenarios, pred = () => true) =>
  (r) =>
    scenarios.includes(r.scenario) && pred(r);

/** Scenarios whose spec installs the longtask/LoAF observers over a measured window. */
const WINDOWED = ["s1", "s3", "s4", "s5"];
/** Of those, the ones that also record the Long Animation Frame fields. */
const LOAF = ["s1", "s3", "s5"];

export const REGISTRY = {
  // ---------------------------------------------------------------- shared window metrics
  // ratioScale: non-negative magnitudes; three conditions on log ratios against the log
  // floor, with the RATIO UNRELIABLE gate covering the zero cases.
  blocking: { kind: "ratioScale", producedOn: on(WINDOWED, (r) => r.level !== "L0M" || r.scenario === "s1") },
  blockingClipped: { kind: "ratioScale", producedOn: on(["s1"]) },
  longestTask: { kind: "ratioScale", producedOn: on(WINDOWED) },
  loafBlockingDuration: { kind: "ratioScale", producedOn: on(LOAF) },
  loafCount: { kind: "diagnostic", producedOn: on(["s1"]) },
  mountMs: { kind: "ratioScale", producedOn: on(["s1"], (r) => r.controlKind !== "mountOnly") },
  actionToWriteTaskEndMs: {
    kind: "ratioScale",
    producedOn: (r) => r.level === "L0M" && writesSentinel(r),
    note: "the verdict-carrying latency metric: sub-frame resolution, includes a per-framework task tail",
  },
  actionSequenceMs: {
    kind: "ratioScale",
    producedOn: on(["s1"], (r) => r.pacing === "selfPaced" && r.level !== "L1"),
    note: "only L0 and L0M have a completion detector, so L1 runs the fixed schedule only",
  },

  // integerCount: DIFFERENCE when the value sets are disjoint and the medians differ by at
  // least one unit; never gated on a floor, so a zero median is comparable.
  mutationRecordCount: { kind: "integerCount", producedOn: on(["s1"], (r) => r.level === "L0M") },
  actionsCompletedInWindow: {
    kind: "integerCount",
    producedOn: on(["s1"]),
    note: "observed on L0 and propagated to every pass of the same arm and round",
  },
  filterCalls: {
    kind: "integerCount",
    producedOn: on(["s1"], (r) => r.level === "L1" && notifiesFramework(r)),
  },
  predicateCalls: {
    kind: "integerCount",
    producedOn: on(["s1"], (r) => r.level === "L1" && notifiesFramework(r)),
  },
  itemAccessorCalls: {
    kind: "integerCount",
    // Present on toggle-only too: the mandated toggle reads id and name to rebuild the item,
    // which is an item access whether or not the framework is notified.
    producedOn: (r) =>
      r.level === "L1" &&
      ((r.scenario === "s1" && isAction(r) && (r.subMode ?? "").includes("shallow")) ||
        (r.scenario === "s3" && notifiesFramework(r))),
    note: "N/A in the deep container: Solid's store rebinds enumerable getters per item",
  },
  componentRenders: {
    kind: "integerCount",
    producedOn: on(["s1"], (r) => r.level === "L1" && notifiesFramework(r) && hasComponentRenders(r)),
    note: "React only; Solid and Svelte component bodies run once, so the metric does not exist",
  },
  consumerUpdates: {
    kind: "integerCount",
    producedOn: on(["s1", "s5"], (r) => r.level === "L1" && notifiesFramework(r)),
  },
  getSnapshotCalls: {
    kind: "integerCount",
    producedOn: () => false,
    note: "React only, recorded when present; not required, since the other two have no analogue",
  },
  effectRuns: { kind: "integerCount", producedOn: () => false, note: "mount-time only; not per action" },

  // diagnostic: reported, never labelled, never the basis of a claim.
  framesToUpdate: { kind: "diagnostic", producedOn: (r) => r.level === "L0" && writesSentinel(r) },
  actionToNextFrameMs: {
    kind: "diagnostic",
    producedOn: (r) => r.level === "L0" && writesSentinel(r),
    note: "frame-quantized and not guaranteed positive; measured to be dominated by the vsync phase",
  },
  phaseOffsetMs: { kind: "diagnostic", producedOn: (r) => r.level === "L0" && writesSentinel(r) },
  scheduleOverrunMs: { kind: "diagnostic", producedOn: on(["s1"], isAction) },
  settledMs: {
    kind: "diagnostic",
    producedOn: on(["s1"], (r) => r.controlKind !== "mountOnly"),
    note: "the one irreducible per-framework asymmetry; never paces a schedule, never forms a ratio",
  },
  preWindowTaskTail: { kind: "diagnostic", producedOn: on(["s1"]) },
  tailWorkAfterWindowMs: { kind: "diagnostic", producedOn: on(["s1"]) },

  // ---------------------------------------------------------------- S2: buffer through state
  bufferBytes: {
    kind: "ratioScale",
    producedOn: on(["s2"], (r) => r.controlKind === "action"),
    note: "read from the field that actually holds the payload: backingStorageSize for a typed array, usedSize for a plain Array",
  },
  copyBytes: {
    kind: "signedScalar",
    producedOn: on(["s2"], (r) => r.controlKind === "action"),
    note: "a non-copying container can read slightly negative, which is why this is signed",
  },
  wrapperBytes: { kind: "signedScalar", producedOn: on(["s2"], (r) => r.controlKind === "action") },
  putHeapDelta: { kind: "signedScalar", producedOn: on(["s2"], (r) => r.controlKind === "action") },
  putOverBuffer: {
    kind: "derivedRatio",
    producedOn: on(["s2"], (r) => r.controlKind === "action"),
    note: "the requirements' 'roughly 2x if it copies' figure: putHeapDelta / bufferBytes",
  },
  traverseMedianRaw: { kind: "ratioScale", producedOn: on(["s2"], (r) => r.controlKind === "action") },
  traverseMedianState: { kind: "ratioScale", producedOn: on(["s2"], (r) => r.controlKind === "action") },
  traverseMedianStateB: { kind: "ratioScale", producedOn: on(["s2"], (r) => r.controlKind === "action") },
  traverseRatioStateOverRaw: {
    kind: "derivedRatio",
    producedOn: on(["s2"], (r) => r.controlKind === "action"),
  },
  rawControlRatio: {
    kind: "derivedRatio",
    producedOn: on(["s2"], (r) => r.controlKind === "action"),
    note: "the instrument's own symmetry check: two byte-identical functions over the same reference",
  },
  drawCount: { kind: "integerCount", producedOn: on(["s2"], (r) => r.controlKind === "action") },
  identical: { kind: "booleanProbe", producedOn: on(["s2"], (r) => r.controlKind === "action") },
  sameBuffer: {
    kind: "booleanProbe",
    producedOn: on(["s2"], (r) => r.controlKind === "action"),
    note: "the copy detector: identity alone cannot distinguish a copy, since a copy preserves nothing of the original buffer",
  },
  prototypeIntact: { kind: "booleanProbe", producedOn: on(["s2"], (r) => r.controlKind === "action") },
  isView: { kind: "booleanProbe", producedOn: on(["s2"], (r) => r.controlKind === "action") },
  writeThrough: { kind: "booleanProbe", producedOn: on(["s2"], (r) => r.controlKind === "action") },
  ctorName: { kind: "diagnostic", producedOn: on(["s2"], (r) => r.controlKind === "action") },
  byteOffset: { kind: "diagnostic", producedOn: on(["s2"], (r) => r.controlKind === "action") },
  byteLength: { kind: "diagnostic", producedOn: on(["s2"], (r) => r.controlKind === "action") },

  // ---------------------------------------------------------------- S3: virtual list + typing
  typedMs: {
    kind: "ratioScale",
    producedOn: on(["s3"]),
    note: "the whole 5-keystroke span, which contains 4 fixed 40 ms waits; S3 installs no sentinel detector, so it has no sub-frame per-keystroke metric",
  },
  renderedRowsBefore: { kind: "integerCount", producedOn: on(["s3"]) },
  renderedRowsAfter: {
    kind: "integerCount",
    producedOn: on(["s3"]),
    note: "the mandated parity value; exact equality across apps gates the comparison table",
  },
  searchCalls: { kind: "integerCount", producedOn: on(["s3"], (r) => r.level === "L1" && notifiesFramework(r)) },
  searchPredicateCalls: {
    kind: "integerCount",
    producedOn: on(["s3"], (r) => r.level === "L1" && notifiesFramework(r)),
  },
  computeWindowCalls: {
    kind: "integerCount",
    producedOn: on(["s3"], (r) => r.level === "L1" && notifiesFramework(r)),
  },

  // ---------------------------------------------------------------- S4: subtree mount/unmount
  cycleMs: {
    kind: "ratioScale",
    producedOn: on(["s4"]),
    note: "L0 carries the verdict; the L1 value is inflated by the DOM-op counters this scenario triggers 15,000 times per row",
  },
  cycles: { kind: "integerCount", producedOn: on(["s4"]) },
  mountedNodes: { kind: "integerCount", producedOn: on(["s4"]) },
  troughNodes: { kind: "integerCount", producedOn: on(["s4"]) },
  peakNodes: { kind: "integerCount", producedOn: on(["s4"]) },
  nodeDelta: {
    kind: "signedScalar",
    producedOn: on(["s4"]),
    note: "sampled between the off and on phases; sampling only after a whole cycle makes this structurally 0",
  },

  // ---------------------------------------------------------------- S5: fine-grained updates
  maxFrameMs: { kind: "ratioScale", producedOn: on(["s5"]) },
  p50FrameMs: { kind: "ratioScale", producedOn: on(["s5"]) },
  p95FrameMs: { kind: "ratioScale", producedOn: on(["s5"]) },
  p99FrameMs: { kind: "ratioScale", producedOn: on(["s5"]) },
  medianDelta: { kind: "ratioScale", producedOn: on(["s5"]) },
  rafWorkMedian: { kind: "ratioScale", producedOn: on(["s5"]) },
  rafWorkMax: { kind: "ratioScale", producedOn: on(["s5"]) },
  frames: { kind: "integerCount", producedOn: on(["s5"]) },
  droppedFrames: {
    kind: "integerCount",
    producedOn: on(["s5"]),
    note: "normalized by the cell's own empty-raf control, so a uniformly half-rate app scores drops rather than renormalizing them away",
  },
  droppedFramesSelfNormalized: { kind: "diagnostic", producedOn: on(["s5"]) },
  sustainedFrameRateRatio: { kind: "derivedRatio", producedOn: on(["s5"]) },
  expectedInterval: {
    kind: "intermediate",
    producedOn: on(["s5"]),
    note: "a recorded input to droppedFrames and sustainedFrameRateRatio, not itself compared",
  },

  // ---------------------------------------------------------------- S6: widget lifecycle
  create: { kind: "integerCount", producedOn: on(["s6"]) },
  update: { kind: "integerCount", producedOn: on(["s6"]) },
  updatesFromChanges: { kind: "integerCount", producedOn: on(["s6"]) },
  destroyWhileMounted: { kind: "integerCount", producedOn: on(["s6"]) },
  destroyAfterUnmount: { kind: "integerCount", producedOn: on(["s6"]) },
  mergedActions: { kind: "integerCount", producedOn: on(["s6"]) },
  leakedInstances: {
    kind: "signedScalar",
    producedOn: on(["s6"]),
    note: "create - (destroyWhileMounted + destroyAfterUnmount); separates recreated-cleanly from recreated-while-leaking",
  },
  identityPreserved: {
    kind: "booleanProbe",
    producedOn: on(["s6"], (r) => r.controlKind === "action"),
    note: "the scenario's headline verdict: create === 1 and updatesFromChanges === 10",
  },
  correctness: { kind: "booleanProbe", producedOn: on(["s6"], (r) => r.controlKind === "action") },
  updatesCoalesced: { kind: "booleanProbe", producedOn: on(["s6"], (r) => r.controlKind === "action") },

  // ---------------------------------------------------------------- S7: retention
  theilSenUsedBytesPerCycle: { kind: "signedScalar", producedOn: on(["s7"]) },
  theilSenBackingBytesPerCycle: { kind: "signedScalar", producedOn: on(["s7"]) },
  theilSenEmbedderBytesPerCycle: { kind: "signedScalar", producedOn: on(["s7"]) },
  lateMinusEarlyUsed: { kind: "signedScalar", producedOn: on(["s7"]) },
  lateMinusEarlyEmbedder: { kind: "signedScalar", producedOn: on(["s7"]) },
  pearsonUsed: {
    kind: "signedScalar",
    producedOn: on(["s7"]),
    note: "the requirements ask for it; it is reported but carries no verdict, because the ambient control that mounts nothing scores just as high",
  },
  nodeReturnDelta: { kind: "signedScalar", producedOn: on(["s7"]) },
  nodesAtStart: { kind: "integerCount", producedOn: on(["s7"]) },
  nodesAtEnd: { kind: "integerCount", producedOn: on(["s7"]) },
  sentinelCollected: {
    kind: "booleanProbe",
    producedOn: on(["s7"], (r) => r.controlKind === "action"),
    note: "the WeakRef leak probe; deref happens in a later task, since deref pins its target for the current microtask checkpoint",
  },
  sentinelFinalized: {
    kind: "booleanProbe",
    producedOn: on(["s7"], (r) => r.controlKind === "action"),
    note: "FinalizationRegistry corroborates the WeakRef result; it never falsifies it",
  },
};

/** Analysis-derived annotations: not metrics, exempt from the registry check. */
export const EXEMPT_ANNOTATIONS = [
  "floor",
  "floorAbs",
  "floorRaw",
  "floorInflated",
  "replicateSpread",
  "slotCorrelation",
  "slotMedians",
  "driftFirstHalf",
  "driftSecondHalf",
  "comparisonCount",
  "expectedSpurious",
  "domShapeHash",
  "nodeParitySpread",
  "l0mObserverCost",
  "refreshHz",
  "domNodes",
  "domOps",
  "intervalSource",
  "observersConstructed",
];

export function requiredKeys(row) {
  return Object.keys(REGISTRY).filter((k) => REGISTRY[k].producedOn(row));
}

export const WINDOW_MS = 3000;
