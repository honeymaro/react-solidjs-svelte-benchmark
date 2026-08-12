# Framework Runtime Cost: React vs SolidJS vs Svelte

This report answers one question.

> When the same algorithm is implemented at the same level of care, how much cost difference does
> the framework runtime itself create?

It does not answer which framework is "better", and it does not predict real product performance.
The full list of exclusions is in section 10.

No expectation was held about which framework would win. Every number below is what the instrument
recorded, and where the instrument turned out to be unable to separate something, that is reported
as an instrument limit, not as a finding about a framework.

## TL;DR

- The axis that resolves is the implementation pattern. Within each framework, promoting a shared
  derivation is worth 3.73x to 7.43x on per-action latency, in both toggle directions. No
  cross-framework difference in that scenario survives both directions.
- The one very large effect is not about update latency. A 1,000,000-element plain `Array` put in
  Solid's `createStore` or Svelte's `$state` takes 405.7 ms and 468.2 ms to traverse, against 0.8 ms
  for the same array in React or behind either framework's documented escape hatch. A
  `Float32Array` passes through all three untouched.
- Counts separate the variants where times cannot: 300 against 10 derivation runs per ten actions in
  S1, and about 100x the consumer updates in S5 for Solid and Svelte. React's naive S5 arm matches
  its own tuned arm, because `React.memo` already prunes.
- S6 is identical across all three frameworks. S7 finds no leaks, and the mandated Pearson r fails
  its own control: the ambient arm that mounts nothing scores higher than the arms that mount.
- S4 spans 11.7 ms to 79.6 ms across frameworks and sub-modes, with the ordering changing by
  sub-mode. It has no noise floor, so those are point estimates.
- At these constants, how the derivation and the state container are written matters more than which
  of the three frameworks is used.

---

## 1. Definitions

**Tie.** Across repeated measurement neither implementation showed a consistent advantage, and the
difference did not reproduce stably enough to be usable for a decision.

**Difference.** For time and heap metrics, all three of the following must hold:

1. the two apps' min/max value ranges do not overlap
2. the median ratio differs from 1 by more than the governing noise floor at that round count
3. the win/loss count is at least `ceil(0.9n)` in the median's direction

Integer metrics use a different rule. Counts do not wobble, so no floor is needed or used. A
difference requires the two sides' observed value sets to be disjoint and the medians to differ by
at least one unit. A median of zero is comparable.

Two further labels, `RATIO UNRELIABLE` and `NO FLOOR - POINT ESTIMATE ONLY`, are neither a
difference nor a tie: both mean the rule could not be applied. Section 13.1 has the full label
inventory, the precedence order, and how ranges are compared.

No statistical significance test was run, so no claim of that kind appears anywhere.
`scripts/check.mjs` greps this file for such phrasing.

---

## 2. Instrumentation noise level

Measured by the step 2a noise batch. `react-naive`'s production build was served on all six
hostnames, so every position provably ran identical bytes (two distinct bundle names across all
648 rows, that app's L0/L1 pair), while the batch kept its real shape: six preview servers, the
mandated rotation, a five-pass forced-collection washout between every run, all three passes. 12
rounds, 648 windows.

The governing floor is the n-matched pair statistic. For a target n, draw n rounds and, for every
pseudo-app pair, form the same quantity the verdict forms: the ratio of two n-round medians. The
floor is `p90(|log ratio|)` over draws and pairs. Two nearby statistics are wrong for this purpose
and err in opposite directions: the p90 spread of individual observations is far too wide (1.77x
here), because a median of n is more stable than one observation; and a subsampled floor that
pools all six positions into a single median is far too tight, because it averages the between-app
term away. Neither is the null distribution of the quantity the verdict compares.

The estimate is Monte-Carlo, so the draw sequence is seeded from a fixed constant and the rounds
are drawn by Fisher-Yates. Both matter. Unseeded, two runs of the analyzer over the same batch
produced mount floors of 0.396 and 0.434, which is the difference between one mount comparison
being a difference and being a tie; a published floor has to be a function of the data alone. And
a `sort(() => rng() - 0.5)` comparator shuffle is not a uniform draw: it inflated the n=5 floor by
about 0.036 and pushed it 0.026 above the n=4 floor, which reads as a property of the measurement
and is a property of the sampler. Fisher-Yates reduces that inversion to 0.0016 in log space
rather than removing it, so the floor is still not strictly monotone in n; the `mountMs` row is
visibly non-monotone (1.64x / 1.49x / 1.52x / 1.45x / 1.37x / 1.32x). At these draw counts the
residual inversion is sampling scatter, not signal.

| Metric | Cell | median | floor(n=4) | min resolvable ratio |
|---|---|---|---|---|
| `actionToWriteTaskEndMs` | L0M fixed, action | 3.50 ms | 0.3550 | 1.43x |
| `mountMs` | L0 fixed, action | 41.25 ms | 0.3991 | 1.49x |
| `actionSequenceMs` | L0M self-paced, action | 1252.65 ms | 0.0080 | 1.01x |
| `blocking`, `blockingClipped`, `longestTask`, LoAF `blockingDuration` | all 8 cells | 0 | absent in 7, 4.50x in 1 | not resolvable |

The floor is nearly flat in n over the range that matters, which is why losing one round to a
browser crash cost no resolving power:

| n | 3 | 4 | 5 | 6 | 8 | 10 |
|---|---|---|---|---|---|---|
| `actionToWriteTaskEndMs` floor | 1.53x | 1.43x | 1.43x | 1.36x | 1.30x | 1.29x |

Three things follow, and they govern every table after this one.

1. A per-action latency difference must be about 43% to mean anything on this machine.
2. Mount cost needs 49%. It is the noisiest of the metrics that carry a verdict; `blocking` in
   the L1 action cell has a wider floor still (4.50x) and carries none.
3. The only time metric with fine resolution is an aggregate, not a per-action value.
   `actionSequenceMs` spans ten actions over about 1.3 s and averaging suppresses per-action noise.

The blocking family is 0 at the median in all 8 noise cells. Its floor is *absent* in seven of
them (no positive value to take a log ratio of) and 4.50x in the eighth, the L1 fixed action cell
- a floor so wide nothing could clear it. Neither the medians nor the floors being zero-or-absent
means the values are always zero: across the 648 noise windows, `blocking` and `blockingClipped`
are non-zero in 11 rows each, `longestTask` in 11 (up to 68 ms), and LoAF `blockingDuration` in
13. They concentrate in the L1 fixed action cell, which is the only one of the eight with a
non-zero floor. The metric is not resolvable here, but it is not identically zero either.

Counters were stable across all 12 rounds: every counter took a single distinct value over 72
windows (`filterCalls` 300, `predicateCalls` 5,400,000, `itemAccessorCalls` 5,400,020,
`consumerUpdates` 300, `componentRenders` 300). That is the premise the count rule rests on, and
it held.

`refreshHz` is 143 or 145 across the batches that record it (729 and 1,230 rows; three rows at
147), with a median rAF delta of 6.90 ms. The headed window is being served frames far faster than
a typical 60 Hz display, not slower. The field is present on exactly the 1,962 S1 rows and absent
from all 900 others (S2's 120 and S3-S7's 780), so it is a property of S1's frame-polling pass
rather than of every run. It is not corrected for, and it sets the quantum of the frame-based
diagnostic in section 7 at about 7 ms.

---

## 3. Versions

Verified against the npm registry and release notes, pinned with no range specifier. Every package
name that appears in more than one app carries the same version everywhere, which is what
`scripts/check.mjs` enforces. The dependency *sets* necessarily differ: React apps carry
`@types/react` and `@vitejs/plugin-react`, Svelte apps carry `svelte-check` and
`@sveltejs/vite-plugin-svelte`, Solid apps carry `vite-plugin-solid`.

| Package | Version |
|---|---|
| `react` / `react-dom` | 19.2.8 |
| `solid-js` | 1.9.14 |
| `svelte` | 5.56.8 |
| `vite` | 8.2.1 (Rolldown) |
| `@vitejs/plugin-react` | 6.0.5 |
| `vite-plugin-solid` | 2.11.14 |
| `@sveltejs/vite-plugin-svelte` | 7.3.0 |
| `svelte-check` | 4.7.5 |
| `@playwright/test` | 1.62.1 (Chromium 151.0.7922.34) |
| `typescript` | 6.0.3 |
| Node | 24.16.0 |
| pnpm | 10.28.0 |

Two departures from "use the latest":

- TypeScript 6.0.3, not 7.0.2. `svelte-check@4.7.5` declares `"typescript": "^5.0.0 || ^6.0.0"`. TypeScript 7
  exposes no stable programmatic API before 7.1 (so `svelte2tsx` cannot load it), removed `baseUrl`,
  and ships no `tsserver` binary. TypeScript touches no measurement (Vite/Oxc does the transpiling)
  and therefore cannot affect any number here.
- pnpm 10.28.0, not 11.21.0, because that is what is installed on the measuring machine. The
  setting that differs between the majors (11's `allowBuilds` versus 10's `onlyBuiltDependencies`) is
  not needed: no dependency in this tree runs an install script.

`solid-js` 1.9.14 is the `latest` dist-tag; the `next` (2.0.0-beta.32) and `beta` (1.10.0-beta.0)
lines are excluded as pre-release.

React Compiler is not enabled. `@vitejs/plugin-react` 6 requires `reactCompilerPreset` composed
with `@rolldown/plugin-babel` and `babel-plugin-react-compiler`, which are `optional: true` peers
and are not installed. `react-naive` therefore receives no automatic memoization and the
naive/tuned contrast is intact.

---

## 4. Fairness enforcement

Everything not framework-specific lives in `packages/core` and every app imports it: data
generation, the derivation, the toggle operation itself, the search filter, the virtual window
computation, canvas drawing, the imperative widget stub, and every counter. `scripts/check.mjs`
fails the batch if an app imports a framework into core, if an app has a dependency outside the
allow-list (`@bench/core` plus the three frameworks), if a shared package's pinned versions differ
across apps, or if an app's toggle does not go through the mandated core operation. The dependency
rule is deliberately coarse: the allow-list is one shared set, so it would not catch a Solid app
declaring a dependency on Svelte. Nothing in the tree does, and the runtime `filterCalls` counts
are the check that actually binds.

Two instrumentation decisions make the counts trustworthy.

There are two builds. Each app is built twice from identical source with the build-time
`__BENCH_LEVEL__` define flipped: `l0` (time) has every counter increment eliminated as dead code,
`l1` (count) has them live. Verified in the emitted bundles: the strings `filterCalls`,
`predicateCalls` and `itemAccessorCalls` are present in every L1 chunk and absent from every L0
chunk. Asserted again at runtime: every L0 row must report an empty counter object. Every
published time comes from L0, every published count from L1.

Items are countable without changing the program. They expose `{id, name, state}` through three
shared getter functions installed with `Object.defineProperty` over `_id`/`_name`/`_state`.
Object-literal getters push items into dictionary mode and a fresh closure per item creates 18,000
hidden classes, so neither is usable here; a prototype-level getter would also preserve one shape
and was not tried. The accessors are installed in both builds so L0 and L1 measure the same object
graph; only the increment inside each getter is gated.

---

## 5. What was measured

Five batches against one identical build set. Changing app code changes the bundle hash, so mixing
results from before and after the fixes would violate this benchmark's own cross-batch rule.
Everything was re-measured.

| Batch | Scenario | Shape | Rows | Wall clock |
|---|---|---|---|---|
| `final-noise` | S1 | one app's bytes on 6 hostnames x 9 rows x 12 rounds | 648 | 51.5 min |
| `final-s1` | S1 | 6 apps + 1 replicate x 19 rows x 5 rounds | 658 | 54.1 min |
| `final-s1b` | S1 | re-run after `final-s1` lost 7 rows to a browser crash | 656 | 55.4 min |
| `final-s2` | S2 | 6 apps x 4 placement modes x 5 rounds | 120 | 6.9 min |
| `final-s3s7` | S3-S7 | 6 apps x each scenario's sub-modes and controls x 5 rounds | 780 | 24.5 min |

Both S1 attempts lost rows to a browser crash (`Target page, context or browser has been closed`,
in `final-s1.log` and `final-s1b.log` nine times each, and in neither of the other three final
batches). The cause was not diagnosed; the disconnect message is consistent with several. The two
attempts recorded 11 and 9 failed tests, and the row losses are 7 and 9, because four of the
eleven failures in the first attempt had already written their row before failing. `final-s1b` is
the published S1 batch, and round 2 is dropped from it uniformly, for every cell rather than only
the nine affected ones, so every S1 comparison rests on the same four rounds and the same n. The
floor is n-matched to 4 accordingly, and section 2 shows it is nearly flat in n.

Rows record the build level, pacing, control kind, rotation and block slot, and the full
per-action series. 2,742 of the 2,862 rows also probe and record the WebGL renderer, and all of
them report `ANGLE (Intel, Intel(R) Iris(R) Xe Graphics (0x000046A8) Direct3D11 vs_5_0 ps_5_0,
D3D11)`, so no software rendering occurred where it was checked. The remaining 120 rows (S6 and
S7) hardcode `renderer: "n/a"` and never run the probe or the anti-SwiftShader assertion - those
two scenarios are judged by counts and heap, not by rendering, so the assertion is absent there;
the analyzer's backstop cannot catch it either. `refreshHz` and `entryBundles` are likewise not
recorded on every row; see section 2.

The 19 rows per arm: 6 fixed action rows (2 toggle directions x L0/L1/L0M), 4 self-paced action
rows (2 directions x L0/L0M, since L1 has no completion detector), and 9 control rows (3 control
kinds x 3 passes). The controls are the mandated no-op, `mount-only` (which puts the window over a
mount so mount cost is its own row rather than a subtraction), and `toggle-only` (which calls the
mandated core toggle and discards the result, intended as a framework-independent per-action
floor). The `toggle-only` control did not work as intended: all 28 of its L0 fixed rows in the
published batch carry `windowOverflow: true`, because with no framework notification the ten
toggles complete far faster than the 3000 ms schedule allots and the row's own completion
accounting flags it. No published number depends on it.

All seven scenarios are implemented in all six apps and were measured at 5 rounds. Every scenario
passes the analyzer's schema validation. Medians, ranges and baseline-relative ratios are analyzer
output; the cross-framework pairwise tables in section 6.2 are computed separately from the same
rows, because the analyzer compares every app against the `react-naive` baseline and does not emit
non-baseline pairs.

---

## 6. Scenario results

S1 is broken out across 6.0 to 6.5 because it is the headline scenario and carries the core
output; S2 through S7 each get one subsection, 6.6 to 6.11.

### 6.0 S1: wide fan-out derived state

18,000 items, a derived list of those with `state === "ready"`, and 30 components subscribing to
it. Ten toggles of a single item's state at distinct deterministic indices, on a fixed 200 ms
wall-clock schedule inside a fixed 3000 ms window. Three further warm-up toggles run before the
window and never enter the series, and the analysis additionally drops the first measured action
as warm-up, so the published medians are over actions 2 to 10 and 4 of the 13 toggles are
discarded.

### 6.1 Counts

| Variant | filterCalls (10 actions) | predicateCalls | per single-item toggle |
|---|---|---|---|
| `naive`, all three frameworks | 300 | 5,400,000 | 30 derivation runs, 540,000 item reads |
| `tuned`, all three frameworks | 10 | 180,000 | 1 derivation run, 18,000 item reads |

These numbers are identical across React, Solid and Svelte. Promoting the shared derivation cuts
item reads by exactly 30x in every framework, because the code being traversed is byte-identical
shared core code. `filterCalls` per toggle is therefore determined by design and cannot
distinguish runtimes. It is a validity assertion that each variant has the intended shape, not a
headline result.

`itemAccessorCalls` came out at 5,400,020 in the naive variants: exactly 20 more than the
5,400,000 predicate reads, being the two reads (`id`, `name`) the mandated toggle performs when
rebuilding the changed item, ten times over. Every item read during the run is accounted for.

`consumerUpdates` is 300 in all six apps (30 consumers x 10 actions): in this sub-mode the
projected value changes on every action, so every consumer must update in every implementation.
The shared derivation's benefit is in derivation runs, not in consumer updates.

`react-tuned`'s `getSnapshotCalls` is 900, three per consumer per action. React calls
`getSnapshot` more than once per component per update (a render-phase read plus a post-commit
tearing check). Without that counter these extra calls would have folded invisibly into React's
time.

### 6.2 Implementation pattern vs. framework runtime

`actionToWriteTaskEndMs`, the verdict-carrying latency metric: time from the state write to the
end of the task containing the final DOM write. Steady-state median of actions 2-10, n=4,
governing floor 1.43x. This table is the `idle -> ready` direction; the `ready -> idle` cell is
reported alongside it below, because the specification makes direction a sub-mode and requires
both.

| App | median | ratio vs `react-naive` | min..max |
|---|---|---|---|
| `react-naive` | 2.85 ms | 1.000 | 2.40..3.30 |
| `solid-naive` | 2.60 ms | 0.912 | 2.00..5.30 |
| `svelte-naive` | 2.90 ms | 1.018 | 2.30..3.40 |
| `react-tuned` | 0.75 ms | 0.263 | 0.60..1.20 |
| `svelte-tuned` | 0.50 ms | 0.175 | 0.50..0.60 |
| `solid-tuned` | 0.35 ms | 0.123 | 0.30..0.50 |

Within-framework, naive to tuned. All three are differences:

| Framework | naive -> tuned | ratio | ranges | wins | verdict |
|---|---|---|---|---|---|
| react | 2.85 -> 0.75 | 3.80x | disjoint | 4/4 | `DIFFERENCE` |
| solid | 2.60 -> 0.35 | 7.43x | disjoint | 4/4 | `DIFFERENCE` |
| svelte | 2.90 -> 0.50 | 5.80x | disjoint | 4/4 | `DIFFERENCE` |

Cross-framework, variant held fixed. The specification makes the toggle direction a sub-mode and
requires both, so every cross-framework claim is stated in both. A difference that appears in one
direction and not the other has, by this report's own tie definition, not reproduced stably enough
to be usable.

| Variant | Pair | `toReady` | `toIdle` | reproduces? |
|---|---|---|---|---|
| naive | react vs solid | 1.10x `TIE` | 1.19x `TIE` | yes (tie) |
| naive | react vs svelte | 0.98x `TIE` | 0.81x `TIE` | yes (tie) |
| naive | svelte vs solid | 1.12x `TIE` | 1.47x `TIE [INCONSISTENT]` | yes (tie) |
| tuned | react vs solid | 2.14x `DIFFERENCE` | 1.88x `TIE [RANGES OVERLAP]` | no |
| tuned | react vs svelte | 1.50x `TIE [RANGES OVERLAP]` | 1.15x `TIE [BELOW FLOOR]` | yes (tie) |
| tuned | svelte vs solid | 1.43x `TIE [INCONSISTENT]` | 1.62x `TIE [RANGES OVERLAP]` | yes (tie) |

Only one naive cell clears the floor: svelte versus solid at 1.47x in `toIdle`, which then fails
on overlapping ranges (1.90..3.90 against 1.80..4.30) and a win count of 2 of 4.

Three of these sit on a 0.6 ms boundary, which is the limit of this instrument.
`performance.now()` resolves to 0.1 ms here and the published values are differences of such
timestamps, so they carry float dust: 0.60000038146972656 and 0.59999990463256836 are both "0.6
ms". A strict `>` on the range test called those two disjoint with a gap of 4.8e-7 ms, while a
bit-identical 0.6 boundary in another pair was correctly called overlapping. The same boundary was
producing opposite verdicts on floating-point representation rather than on measurement. The
disjointness test now requires a gap larger than 1e-6 ms, and the table above is the result.

Detail for the tuned pairs, n=4, floor 1.43x:

| Direction | Pair | medians | ranges | gap at the boundary | verdict |
|---|---|---|---|---|---|
| toReady | react vs solid | 0.75 vs 0.35 | 0.60..1.20 vs 0.30..0.50 | 0.10 ms, one full tick | `DIFFERENCE` |
| toIdle | react vs solid | 0.75 vs 0.40 | 0.60..1.00 vs 0.40..0.60 | 4.8e-7 ms, float dust | `TIE [RANGES OVERLAP]` |
| toReady | react vs svelte | 0.75 vs 0.50 | 0.60..1.20 vs 0.50..0.60 | 4.8e-7 ms, float dust | `TIE [RANGES OVERLAP]` |
| toIdle | react vs svelte | 0.75 vs 0.65 | 0.60..1.00 vs 0.60..0.70 | overlapping | `TIE [BELOW FLOOR]` |

Within-framework, all three are differences in both directions (react 3.80x / 3.73x, solid 7.43x /
5.87x, svelte 5.80x / 5.31x), and none of those rests on a sub-tick boundary.

In the plan's notation, on logs: `D_within = 2.005` (solid, toReady, 7.43x), `D_across = 0.762`
(tuned react versus solid, toReady, 2.14x), `D_diff = +1.243`. `D_across` is a maximum over pairs
and so is computed from that 2.14x cell whether or not it carries a verdict; the pattern delta
exceeds the runtime delta by a factor of e^1.243 = 3.5 on this cell.

The implementation-pattern delta resolves and the framework-runtime delta does not.
Within-framework differences hold in both directions at 3.73x to 7.43x. No cross-framework
difference survives both directions.

The naive/tuned result is specific to 30 consumers and 18,000 items; no fan-out sweep was run.

### 6.3 Mount cost

`mountMs`, L0 fixed action rows, `idle -> ready` direction, governing floor 1.49x. Ratios are
computed from the unrounded medians, not from the rounded column.

| App | median | ratio | min..max | vs `react-naive` |
|---|---|---|---|---|
| `react-naive` | 33.55 ms | 1.000 | 28.1..43.8 | baseline |
| `svelte-naive` | 31.70 ms | 0.945 | 24.4..35.7 | 1.06x `TIE [BELOW FLOOR]` |
| `react-tuned` | 28.20 ms | 0.841 | 22.9..43.5 | 1.19x `TIE [BELOW FLOOR]` |
| `solid-naive` | 25.10 ms | 0.748 | 15.9..32.9 | 1.34x `TIE [BELOW FLOOR]` |
| `svelte-tuned` | 21.95 ms | 0.654 | 14.4..26.0 | **1.53x `DIFFERENCE`** |
| `solid-tuned` | 16.80 ms | 0.501 | 12.5..19.7 | **2.00x `DIFFERENCE`** |

Two arms clear the floor with disjoint ranges: `solid-tuned` at 2.00x and `svelte-tuned` at 1.53x.
Both are cross-variant as well as cross-framework comparisons against the `react-naive` baseline,
which is the slowest naive mount, so they say that two of the three tuned arms beat it - not that
Solid or Svelte mounts faster than React. The `toIdle` cell orders the two tuned arms the other
way round (svelte-tuned 17.85 ms below solid-tuned 19.10 ms), so this table is a spread, not a
ranking.

### 6.4 Blocking

`blocking = sum(max(0, duration - 50))` over long tasks starting inside the fixed 3000 ms window,
plus `blockingClipped`, `longestTask` and LoAF `blockingDuration`.

All four are 0 at the median in 75 of the 76 metric-by-cell combinations, so almost every ratio
prints `RATIO UNRELIABLE` rather than a number and the metric carries no verdict.

One combination is not, and the analyzer printed a ratio for it. In the `L1 fixed mountOnly` cell,
`blockingClipped` has a non-zero median for two apps: `react-naive` 6.0 ms and `svelte-naive` 18.5
ms, a 3.08x ratio, printed as `blockingClipped svelte-naive 3.083 3/4 NO FLOOR - POINT ESTIMATE
ONLY`. It carries no verdict (3-of-4 wins, and S1's noise batch never ran the `mountOnly` control
so no floor exists for that cell), but it is the one place in this scenario where the blocking
family separates two frameworks by more than a factor of three.

Across the 532 rows the verdicts are computed over (the published batch with round 2 dropped), the
row-level picture is:

| Metric | non-zero rows | values (ms) | control kinds |
|---|---|---|---|
| `blocking` | 1 | 9 | action |
| `blockingClipped` | 10 | 2 to 26 | 9 `mountOnly`, 1 action |
| `longestTask` | 2 | 50, 59 | action |
| LoAF `blockingDuration` | 2 | 2.1, 10.4 | action |

Two tasks crossed 50 ms, both in `solid-naive` L1 rows; the 59 ms one produced the single 9 ms of
`blocking` (59 - 50 = 9). `blockingClipped` diverged from `blocking` in nine `mountOnly` rows,
which is the case section 12 item 3 describes.

### 6.5 actionSequenceMs

`actionSequenceMs` on L0M self-paced rows has the narrowest floor measured (1.01x), and is still
nearly useless here. The scope matters: at L0 the same cell orders the apps differently and
`solid-naive` is not the outlier (react-naive is slowest there at 1296.3 ms), so the separation
below is a property of the L0M pass, not of self-paced rows in general.

| App | median | App | median |
|---|---|---|---|
| `svelte-naive` | 1239.0 ms | `react-tuned` | 1242.5 ms |
| `svelte-tuned` | 1239.3 ms | `solid-tuned` | 1249.1 ms |
| `react-naive` | 1244.3 ms | `solid-naive` | 1295.4 ms |

Ten actions each hold a fixed 120 ms quiescence, so 1,200 of about 1,244 ms is constant. The
framework's work is the remaining 44 ms, or 3.5% of the value, which explains the narrow floor: a
quantity that is mostly constant reproduces well. A narrow noise floor measures resolution, not
signal. The one arm that separates is `solid-naive` at 1295.4 ms, about 50 ms (4%) above the
others and above the floor, meaning roughly 5 ms per action of work that `actionToWriteTaskEndMs`
does not capture, since that metric ends at the close of the task containing the DOM write.
Recorded as an observation; attributing it would need a profiling pass that was not run.

---

### 6.6 S2: large buffers through the reactivity layer

`Float32Array(5_000_000)`, plus a labelled secondary batch of 1,000,000 numbers in a plain
`Array`. Allocate, put it in the app's container, have a component read it and draw to canvas,
then traverse 1,000,000 elements.

The `naive` arms use each framework's default container (React: a fresh state object; Solid:
`createStore`; Svelte: `$state`). The `tuned` arms use the documented escape hatch (React: a plain
ref object plus a version counter; Solid: `createSignal` holding the raw buffer; Svelte:
`$state.raw`). React's ref is a module-scope `{ current }` object rather than the `useRef` hook,
which is the same thing for the measured question, since React never reads either.

#### Heap: copy detection

`bufferBytes` is measured in whichever CDP field actually holds the payload, `backingStorageSize`
for a typed array and `usedSize` for a plain `Array`. Both come out essentially exact (the
typed-array figure is identical in all 60 rows; the plain-array one varies slightly by app, and
its range is given):

| Allocation | Field | measured | nominal |
|---|---|---|---|
| `Float32Array(5_000_000)` | `backingStorageSize` | 20,000,000 | 20,000,000 |
| `Array` of 1,000,000 doubles | `usedSize` | 8,001,704 to 8,002,884 | 8,000,000 |

The heap utility returns four fields because the relevant field differs by allocation kind.
Reading `usedSize` for a typed array reports 1,848 to 2,768 bytes for a 20 MB buffer (measured
across the 60 typed-array rows), so a framework that copied the whole thing would have been
reported as very nearly free.

`copyBytes` is 11 bytes for every app, both typed-array placements, all five rounds. No framework
copies the buffer, so the "roughly 2x if it copies" case does not arise for typed arrays:
`putHeapDelta / bufferBytes` runs 0.00106 to 0.00189 against the 2.0 a copy would produce.

Five independent probes agree unanimously across all apps and both placements (three further
non-boolean fields, `ctorName`, `byteOffset` and `byteLength`, are recorded and also agree):

| Probe | `bare` | `nested` |
|---|---|---|
| `readBack() === raw` | true, all six | true, all six |
| `readBack().buffer === raw.buffer` (the copy detector) | true | true |
| prototype is `Float32Array.prototype` | true | true |
| `ArrayBuffer.isView` | true | true |
| write-through (`readBack()[0] = x` visible on `raw`) | true | true |

Identity alone would not have been enough: a copy preserves nothing of the original `ArrayBuffer`,
so `readBack().buffer === raw.buffer` is the probe that decides this. React's `true` follows from
React not proxying state at all.

Where the containers do diverge is the wrapper cost of proxying a plain array. The figures below
are gross `wrapperBytes`, and every container pays a 21 to 37 KB baseline that has nothing to do
with proxying (it is the same in the typed-array placements, where nothing is proxied at all). The
proxy-attributable delta is the jump between placements: +146 KB for Solid (23.7 KB bare to 169.7
KB plain) and +142 KB for Svelte (35.9 to 178.1). Note that react-naive's 36 KB baseline exceeds
solid-tuned's 21 KB, which is a container difference and not a proxy one.

| App | Container | `wrapperBytes` for a 1M plain array |
|---|---|---|
| `react-naive` / `react-tuned` | state object / ref + version | 36 KB / 37 KB |
| `solid-tuned` | `createSignal` | 21 KB |
| `svelte-tuned` | `$state.raw` | 33 KB |
| `solid-naive` | `createStore` | 170 KB |
| `svelte-naive` | `$state` | 178 KB |

A proxy costs 170 to 178 KB of wrapper objects at put time (kB here is 1,000 bytes). That is all
it costs there, not one signal per element: 169,748 bytes over 1,000,000 elements is 0.17 bytes
each. The two frameworks get there differently. Solid gates source creation on an active listener,
so an untracked read allocates nothing. Svelte has no such gate - it creates a source on the first
read of any writable own property, tracked or not, and allocates a `length` source eagerly when
the proxy is built - so its 178 KB is a per-object cost that simply has not been driven per
element by the time the heap is sampled.

#### Traversal

Median of 24 interleaved repetitions per reference, first 3 discarded, 1,000,000 elements, 5
rounds.

A `Float32Array` passes through all three reactivity layers untouched. The traversal ratio
(reference read from state versus the raw one) is 1.00 to 1.09 for every app in both placements.
That span sits inside a single measurement quantum: these traversals take 0.6 to 1.3 ms and
`performance.now()` resolves to 0.1 ms here, so one tick is 8% to 17% of the value. The span is
below what this timer can resolve. This matches what both frameworks' sources say: Solid's
`isWrappable` and Svelte's proxy gate wrap only plain objects and arrays, and React does not proxy
state at all.

A plain array behaves differently, and the probes show why before the timings do. In plain mode
the two default containers stop returning the original object at all:

| Probe, `plain` mode | react-* | solid-tuned | svelte-tuned | solid-naive | svelte-naive |
|---|---|---|---|---|---|
| `readBack() === raw` | true | true | true | false | false |
| write-through | true | true | true | false | false |

That is the proxy, observed directly: `createStore` and `$state` hand back a wrapper, and a write
through the wrapper does not reach the raw array. The timings below are the cost of reading
through it.

| App | Container | via state | min..max | own raw baseline | ratio | `wrapperBytes` |
|---|---|---|---|---|---|---|
| `react-naive` | state object | 0.8 ms | 0.80..1.00 | 0.8 ms | 1.0 | 36.4 KB |
| `react-tuned` | ref + version | 0.9 ms | 0.80..1.00 | 0.8 ms | 1.1 | 36.6 KB |
| `solid-tuned` | `createSignal` | 0.9 ms | 0.80..1.10 | 0.8 ms | 1.1 | 21.3 KB |
| `svelte-tuned` | `$state.raw` | 1.1 ms | 0.80..1.20 | 1.0 ms | 1.1 | 33.4 KB |
| `solid-naive` | `createStore` | 405.7 ms | 404.30..424.50 | 11.7 ms | 34.7x | 169.7 KB |
| `svelte-naive` | `$state` | 468.2 ms | 451.60..500.80 | 11.6 ms | 40.4x | 178.1 KB |

The two groups do not overlap: the slowest unproxied value is 1.20 ms and the fastest proxied one
is 404.30 ms, more than 330x apart with five rounds each. Against the `react-naive` baseline of
0.8 ms, `solid-naive` is 507x and `svelte-naive` is 585x. This clears conditions 1 and 3 of the
difference rule by orders of magnitude. No S2 noise floor was measured, so the analyzer reports
these as `NO FLOOR - POINT ESTIMATE ONLY`.

Both escape hatches remove it completely: `createSignal` and `$state.raw` read at 0.9 and 1.1 ms
against React's 0.8, all four inside one or two 0.1 ms ticks of each other.

The default containers in Solid and Svelte proxy a plain array; their documented escape hatches do
not. Within those two frameworks the container choice is worth 426x (Svelte, 468.2 against 1.1) to
451x (Solid, 405.7 against 0.9) on this workload. React has no equivalent cliff because it does
not proxy. This is the one place in the benchmark where the measured effect is directly tied to a
documented difference in the frameworks' default state containers.

Avoiding it: nothing is needed for typed arrays. For large plain arrays or object graphs, use
`$state.raw` in Svelte and `createSignal` instead of `createStore` in Solid. React needs no escape
hatch, since it does not proxy.

One asymmetry in this table is unaccounted for. `svelte-naive` records `drawCount = 2` in all five
plain-mode rounds while every other app records 1: it runs the canvas draw twice before the
measured traversal, and that draw itself traverses the array. So the app with the largest number
is also the one that entered its measurement having made an extra pass over the shared `arr[i]`
site. The effect's direction is not established here, and every figure derived from svelte-naive's
468.2 ms carries the caveat: the 585x baseline-relative ratio, the 40.4x within-app ratio, and the
426x escape-hatch comparison. It does not threaten the qualitative result, since `solid-naive` has
the same `drawCount` as the unproxied apps and still reads 405.7 ms, but it does mean Solid and
Svelte are not cleanly comparable to each other in this mode.

#### Inline-cache interaction

The raw baselines in the table above are not comparable across rows. In the two proxied rows the
in-page raw baseline is 11.7 and 11.6 ms while React's is 0.8 ms, for the *same* unproxied plain
array: 14.6x and 14.5x. The proxied traversal ran first in the same page and made the shared
`arr[i]` site polymorphic, degrading the baseline that followed. That is why this report quotes
both the within-app ratio (34.7x, 40.4x, against a degraded baseline) and the cross-app comparison
against `react-naive` (507x, 585x, against a clean one).

The sentinel control avoids the same trap from the other direction: it allocates the same 20 MB
buffer but puts a plain `Number` in the container, so it performs no traversal at all and cannot
pollute the shared site. All 30 sentinel rows report `null` for every traversal metric. (Its
`copyBytes` is 9 for the two React arms and 0 for the other four, which is why the 11-byte claim
above is scoped to the two placements that put the buffer itself in state.)

`sumRangeA` and `sumRangeB` exist as two byte-identical functions for this reason, and the
raw-versus-raw control confirms the instrument itself stays symmetric.

---

### 6.7 S3: virtual list with keystroke filtering

18,000 rows, about 20 visible, all virtualization arithmetic in `core.computeWindow` and all
filtering in `core.filterByQuery`. No app uses a virtualization library. Four characters typed
with the mandated fixed 40 ms delay. The control types the same characters with the app's
subscription disabled, so the handler writes to a non-reactive variable.

| App | rendered rows after typing | `searchCalls` | `searchPredicateCalls` | `typedMs` |
|---|---|---|---|---|
| react-naive / react-tuned | 12 | 4 | 72,000 | 221 / 229 ms |
| solid-naive / solid-tuned | 12 | 4 | 72,000 | 228 / 228 ms |
| svelte-naive / svelte-tuned | 12 | 4 | 72,000 | 229 / 228 ms |

The exact-match row-count gate passes: all six render 12 rows, so they are showing the same thing.

All six perform exactly 4 filter passes, which is what makes the cross-framework count comparison
valid. It is easy to lose: reading a non-memoized `view()` helper in two places in the template
(the list height and the rows) runs the filter twice per keystroke, and a `createMemo` on that
helper is what holds it to one. That is an implementation property, not a framework one.

`typedMs` medians span 221 to 229 ms, a 3.6% spread, but the individual runs span 207 to 254 ms,
so the medians are far tighter than the data. The value also contains 160 ms of mandated fixed
waiting (4 keystrokes x 40 ms, where Playwright sleeps between keydown and keyup of each key), so
the framework-attributable portion is roughly 60 to 70 ms. The times in this table come from L0
and the counts from L1. S3 installs no sentinel detector, so it has no sub-frame per-keystroke
latency metric; its verdict rests on this whole-sequence span. That is a limitation of this
scenario's harness. `blocking` is 0 in all six apps: four keystrokes over a 20-row window never
approach the 50 ms threshold.

### 6.8 S4: subtree mount and unmount

300 nodes, exactly 4 `data-*` attributes each, toggled off and on 10 times. Three sub-modes.

Outside S2 this is the clearest cross-framework effect in the report, and its ranking depends on
the sub-mode. L0 cycle time for 10 off-and-on cycles:

| App | `spread` | `dynamic` | `static` |
|---|---|---|---|
| `react-naive` | 31.9 ms | 35.4 ms | 29.7 ms |
| `react-tuned` | 34.9 ms | 31.3 ms | 28.3 ms |
| `solid-naive` | 51.6 ms | 25.9 ms | 12.2 ms |
| `solid-tuned` | 50.9 ms | 24.5 ms | 11.7 ms |
| `svelte-naive` | 76.4 ms | 74.0 ms | 42.1 ms |
| `svelte-tuned` | 79.6 ms | 79.0 ms | 44.7 ms |

By median, React is lowest in `spread`, Solid in `dynamic` and `static`, and Svelte is highest in
all three. Solid's span across sub-modes is 4.4x (11.7 to 51.6 ms) against React's 1.25x (28.3 to
35.4 ms). S4 has no noise floor, so these are point estimates and the orderings are not verdicts.
Naive and tuned barely differ; S4 has no variant distinction by design.

The counts show the mechanism:

| App | sub-mode | `setAttribute` | `cloneNode` | `createElement` | `nodeDelta` |
|---|---|---|---|---|---|
| react-naive / react-tuned | all three | 15,000 | 0 | 3,000 | 300 |
| solid-*, svelte-* | `spread`, `dynamic` | 12,000 | 3,000 | 0 | 300 |
| solid-*, svelte-* | `static` | 0 | 3,000 | 0 | 300 |

React creates each node and sets five attributes on it, in every sub-mode. Solid and Svelte clone
3,000 parsed templates and never call `createElement` at all, and in `static` they set no
attributes either: all five constant values (the four `data-*` plus `class`) are baked into the
cloned template, so the whole per-node attribute cost disappears. That is the mechanism behind
Solid's 12.2 ms static result. The DOM-op counts have to be read per sub-mode.

Svelte additionally records `className` = 3,000 in `spread`, so its attribute writes there total
15,000 like React's rather than 12,000; React routes `class` through `setAttribute` while Svelte
uses the `className` setter, so the two land in different counters. This is why the mandated
`createElement`/`appendChild` counts cannot be read as a cross-framework work measure: a framework
can produce 3,000 nodes while calling both zero times.

React's toggle has to schedule each phase inside `flushSync`'s callback. Scheduled outside it, the
two phases land in one default-lane batch, React sees the final state equal the current state and
bails out entirely, recording zero DOM operations and 0.6 ms for what should be 3,000 node
creations.

Times come from the L0 build because L1 wraps every one of this scenario's 6,010 to 39,050
prototype calls in a counter (React 24,000 in every sub-mode; Solid 18,010 in `spread` and
`dynamic` but only 6,010 in `static`; Svelte 24,050 to 39,050). The measured L1-versus-L0
difference does not cleanly show that cost, though: across the nine naive cells it ranges from
-28% to +21%, and the tuned arms swing -17% to +40%. Only the three naive `spread` cells sit in a
consistent +11% to +18% band. With the raw L0 runs behind that 31.9 ms median spanning 27.9 to
48.0 ms, the scatter is consistent with round-to-round noise rather than with a measurable
wrapping cost, so no counter-overhead figure is claimed here.

`nodeDelta` is 300 in every app, sampled between the off and on phases. Sampling only after a
complete off-and-on cycle never observes the trough and reports 0 for every app.

### 6.9 S5: high-frequency fine-grained updates

1,000 independent values, 10 updated per animation frame from `core.nextBatch`, for 3 s.

| App | frames | p95 frame | max frame | dropped | control frames | `consumerUpdates` |
|---|---|---|---|---|---|---|
| `react-naive` | 424 | 7.1 ms | 14.0 ms | 9 | 433 | 4,190 |
| `react-tuned` | 428 | 7.1 ms | 14.0 ms | 5 | 434 | 4,320 |
| `solid-naive` | 426 | 7.1 ms | 14.0 ms | 7 | 434 | 417,000 |
| `solid-tuned` | 433 | 7.1 ms | 7.4 ms | 0 | 433 | 4,320 |
| `svelte-naive` | 394 | 13.9 ms | 14.3 ms | 39 | 434 | 397,000 |
| `svelte-tuned` | 429 | 7.1 ms | 20.8 ms | 4 | 434 | 4,280 |

The effect of the coarse-container implementation differs by framework. Solid and Svelte's naive
arms perform about 100x the consumer updates of their tuned arms (417,000 and 397,000 against
roughly 4,300, so 96.5x and 92.8x), the coarse-versus-fine distinction the variants were built to
expose. React's naive arm performs 4,190, indistinguishable from its own tuned arm, because
`React.memo` on the cell component already prunes the 990 cells whose props did not change:
`consumerUpdates / frames` is 9.98 in every React round, which is the 10 changed cells and nothing
else. React gets the tuned behaviour without the tuned implementation here. The same ratio holds
for the tuned arms of the other two frameworks (`svelte-tuned` 9.98, `solid-tuned` exactly
10.000), so the figure identifies fine-grained updating rather than anything specific to React.

(Every figure in this table is a 5-round median, this column included. An earlier draft printed
round-0 values in this one column, which flattered the naive/tuned ratios to 99.1x and 97.3x.)

`svelte-naive` is the only arm that converts that work into frame loss in every round: 394 frames
against the control's 434, p95 13.9 ms against 7.1 ms elsewhere, 39 dropped at the median, and all
five rounds degraded. The distinction is a matter of frequency rather than kind, though, and the
medians overstate it: `react-naive` also hits p95 13.9 ms with 43 and 39 dropped frames in two of
its five rounds while doing 1% of the work, and `solid-naive` drops 51 and 30 frames in two
rounds. Counting a round as degraded when it drops more than 10 frames: svelte-naive 5 of 5,
react-naive and solid-naive 2 of 5, svelte-tuned 1 of 5, solid-tuned and react-tuned 0 of 5.

S5 needs an L1 pass, or `consumerUpdates`, the single metric that separates the variants, is never
collected at all. And `expectedInterval` must come from the `empty-raf` control rather than from
each row's own median: self-derived, it makes `sustainedFrameRateRatio` identically 1.0 by
construction and scores a steadily half-rate app as zero dropped frames. The control runs first in
every cell and defines the cadence the other rows are measured against.

### 6.10 S6: imperative library lifecycle

Judged by count, not time, so it is independent of CPU load. A stub widget is mounted from a
framework effect and the state is then changed ten times.

| Variant | `create` | updates from the 10 changes | `destroyWhileMounted` | `destroyAfterUnmount` | `leakedInstances` | `identityPreserved` |
|---|---|---|---|---|---|---|
| `naive`, all three | 11 | 10 | 10 | 1 | 0 | false |
| `tuned`, all three | 1 | 10 | 0 | 1 | 0 | true |

`create = 11` matches the failure defined in the specification: the changing value sits in the
create effect's dependency set, so the widget is torn down and rebuilt on each of the ten changes.
In a real product that is the bug where the widget's scroll position, sort order or zoom level
resets ten times.

The four-way split makes the result precise. Every naive arm destroys the previous instance each
time (`destroyWhileMounted = 10`), so `leakedInstances = 0` and `correctness` passes: this is
"recreated cleanly", not "recreated while leaking". A single `create === 1` column could not have
separated those, and the leaking case is the more serious one.

The numbers are identical across all three frameworks, so S6 is a pure implementation-pattern
result in the counted operations. S6 runs at L1 only and measures no time, so the identical counts
show that the three frameworks perform the same widget operations, and say nothing about what
those operations cost.

### 6.11 S7: memory retention and reclamation

The S4 `spread` subtree mounted and unmounted 20 times, with five forced collections and a
four-field heap sample after each cycle. The ambient-drift control mounts nothing and runs the
same 20 windows.

| App | Theil-Sen `usedSize` B/cycle | ambient control | net | Pearson r | r, ambient control | node return | sentinel collected |
|---|---|---|---|---|---|---|---|
| `react-*` | 5,152 | 1,083 | 4,069 | 0.80 | 0.86 | 0 | true, 5/5 |
| `svelte-*` | 4,004 | 1,024 | 2,980 | 0.84 | 0.86 | 0 | true, 5/5 |
| `solid-*` | 2,016 | 1,306 | 710 | 0.83 | 0.87 | 0 | true, 5/5 |

**No app leaks.** The `WeakRef` probe reports the sentinel collected in every app and every round,
the DOM node count returns to baseline after every cycle (`nodeDelta = 0`), and the residual slope
is a few kilobytes per cycle against an ambient baseline of about 1 KB. Naive and tuned give
identical figures at the median, which is the consistency check this scenario should pass, since
S7 has no variant distinction; per-round they do vary (solid-naive spans 1,989 to 2,371 B/cycle, a
19% spread), and the table prints no range.

One caveat on the control: the ambient arm is nearly deterministic, with only 2 to 4 distinct heap
series across its 10 runs per framework, against 7 to 10 for the action arm. The control column
therefore carries close to a single observation's worth of independent information, and Solid's
net of 710 B/cycle is the figure most exposed to that, being the smallest difference against the
largest baseline.

The specification asks for a Pearson correlation, and it does not survive its own control. The
ambient control, which mounts nothing, has a higher r (0.86 to 0.87) than the action arms (0.80 to
0.84). Pearson r is not useful as a leak discriminator here. The verdict instead rests on the
Theil-Sen slope against the ambient control, the `WeakRef` probe, and the node-count return.

---

## 7. Instrumentation limits

The mandated `blocking` metric has no resolving power in these scenarios. It is 0 at the median in
every S1 cell, so every ratio prints `RATIO UNRELIABLE` and no comparison can rest on it. That is
not because tasks never cross the 50 ms long-task threshold - two did, at 50 and 59 ms, both in
`solid-naive` L1 rows (section 6.4) - but because they are rare enough that the median is zero
regardless: a single toggle over 18,000 items costs a few milliseconds even when the derivation
runs 30 times. The metric is also bounded above by `windowMs - 50`, so it saturates as soon as
per-action cost exceeds the action interval. It is reported as specified with its floor and
ceiling stated beside it, and a metric with no 50 ms floor carries the latency verdict instead.

A frame-based latency metric measures vsync phase. "Time from the action to the next animation
frame in which the sentinel changed" is the obvious latency metric and cannot carry a verdict. One
`react-naive` window from the published S1 batch, ten actions, `refreshHz` 143 so the frame period
is 6.99 ms:

```
actionToNextFrameMs  1.5  0.0  6.5  6.2  6.2  6.2  6.4  6.4  6.5  6.3
phaseOffsetMs        5.4  6.8  0.5  0.6  0.6  0.6  0.7  0.6  0.5  0.5
sum                  6.9  6.8  7.0  6.8  6.8  6.8  7.1  7.0  7.0  6.8
framesToUpdate         1    1    1    1    1    1    1    1    1    1
```

The two rows sum to one frame period on every action of this window, and across the corpus they
sum to `framesToUpdate` periods (4,717 of the 4,720 actions that record both fields, within 1.5
ms)
- one period on 4,601 of them and two on the other 119. Within the window they trade off
against each other: the first two actions land late in a frame (small `actionToNextFrameMs`, large
phase) and the rest land early. The metric swings over 0.0 to 6.5 ms within a single window while
carrying no information about the framework's work: it is the vsync phase at the moment of the
action.

"The update always lands on the next frame" is nearly but not entirely true: `framesToUpdate` is 1
for 4,745 actions and 2 for 185, so 3.8% take two frames. Had it stayed primary, that phase noise
would have been published as a framework comparison. It is now a reported diagnostic, and the
verdict-carrying metric is `actionToWriteTaskEndMs`, observed with a MutationObserver configured
`characterData: true` on one dedicated text sentinel.

(`characterData: true` matters. An observer with only `childList` on a text node delivers zero
records for a `nodeValue` write, which is how all three frameworks update text; the harness
patches `CharacterData.prototype.data` generically for the same reason.)

---

## 8. DOM equivalence

The comparison is only meaningful if the apps build the same DOM. Measured at the end of every S1
run in the headline configuration:

| App | elements | text nodes | empty text | comments | shape hash |
|---|---|---|---|---|---|
| react-naive / react-tuned | 38 | 38 | 0 | 0 | `a9a85b04` |
| solid-naive / solid-tuned | 38 | 38 | 0 | 0 | `a9a85b04` |
| svelte-naive / svelte-tuned | 38 | 40 | 2 | 0 | `a9a85b04` |

The mandated 6% tolerance on `document.getElementsByTagName("*").length` is met with a spread of
exactly 0: all six render 38 elements, and the structural shape hash is identical across all six,
with no variance in any field across all 1,962 S1 rows. It is met, not enforced: the parity values
are recorded on every row and were checked by hand, but no 6% assertion exists in the specs or the
analyzer, so a future breach would be visible in the data without failing anything.

Svelte carries two extra text nodes, the empty anchors its `{#each}` block writes at list
boundaries. That is how the framework represents a list internally rather than a difference in
rendered output. It is treated like a template marker comment: excluded from the shape hash and
reported separately as `emptyText` on every row.

S4 parity likewise passes at 308 elements for all six, with Svelte's 302 anchor comments and empty
text nodes reported separately.

---

## 9. Design constants

| Constant | Value |
|---|---|
| S1 items | 18,000 |
| S1 consumers | 30 |
| S1 ready fraction | 0.1 |
| S1 actions per run | 10 |
| S1 action interval | 200 ms |
| S1 warm-up actions (excluded) | 3 |
| Measurement window | 3000 ms (one length for every scenario) |
| Post-action quiescence (S1 only) | 120 ms |
| Between-run washout | 250 ms |
| Rounds per official batch | 5 (S1 published at 4 after a crashed round) |
| Noise batch rounds | 12 |
| S4 nodes / attributes | 300 / 4 |
| S5 values / per frame | 1,000 / 10 |
| S3 keystrokes / per-key delay | 4 / 40 ms |
| S2 traversal length | 1,000,000 |

Changing any of these changes every ratio in this report. In particular the naive variant's cost
is `consumers x items` predicate calls by construction, so the naive/tuned ratio measured at one
grid point is partly a statement about the choice of 30 and 18,000.

---

## 10. Not measured

- Which framework is "better". Developer experience, ecosystem and hiring were not measured.
- Real product performance. Implementation quality dominates there, and these clean-room numbers
  should not be used to predict it.
- The naive/tuned delta is not the cost of a typical developer mistake. The duplicated-derivation
  shape is *constructed* for Solid and Svelte; it is not an observed idiomatic error in those
  frameworks.
- React Compiler, Svelte's legacy non-runes mode, Solid's `next` and `beta` lines, SSR and hydration,
  bundle size and transfer cost, cold start and TTI, mobile and low-end CPUs, and any browser other
  than the bundled Chromium 151.
- The JSX/TS transform differs per framework (Oxc for React, Babel for Solid, the Svelte compiler for
  Svelte) even though the bundler and minifier are shared across all six apps.
- Bundler-level specialization of shared core code, and V8 cross-module inlining differences.
- Playwright injects flags into every run (PaintHolding disabled, back-forward cache disabled,
  `--allow-pre-commit-input`, renderer backgrounding and background timer throttling disabled). These
  change paint and input behaviour relative to a user's own Chrome.
- A published time and its own counts do not come from the same run. Times come from the L0 build and
  counts from the L1 build, paired per batch rather than per row.
- `itemAccessorCalls` counts reads that reach the item object, not reads a framework serves from its
  own internal sources.
- `componentRenders` does not exist as a concept in two of the three frameworks: Solid and Svelte
  component bodies run once and do not re-run on update.
- S3 has no sub-frame latency metric. It installs no sentinel detector, so its latency figure is a
  whole-sequence span containing 160 ms of fixed waiting.
- The fan-out and item-count sweeps were not run, so the crossover point where the pattern delta equals
  the runtime delta was not located.
- Statistical significance. No test was run.

## 11. Reproducing

```
pnpm install
pnpm exec playwright install chromium
pnpm run check                       # pre-batch invariants
pnpm run build                       # 6 apps x 2 levels = 12 builds
node bench/run.mjs --noise --rounds 12 --batch final-noise --scenarios s1
node bench/run.mjs --rounds 5 --batch final-s1b  --scenarios s1
node bench/run.mjs --rounds 5 --batch final-s2   --scenarios s2
node bench/run.mjs --rounds 5 --batch final-s3s7 --scenarios s3,s4,s5,s6,s7
node bench/analyze.mjs --batch final-noise
node bench/analyze.mjs --batch final-s1b --drop-round 2
node bench/analyze.mjs --batch final-s2
node bench/analyze.mjs --batch final-s3s7
```

Raw data is kept as produced in `bench/results/runs.jsonl` (all batches, selected with `--batch`),
the floors in `bench/results/noise.json`, and untruncated run logs in `bench/logs/`. **2,862
recorded runs** across the five final batches (`final-s1` is superseded by `final-s1b` and is
retained only as raw data).

`node bench/analyze.mjs` refuses to produce the analysis and exits 2 if any harness invariant is
broken: a dev-server row, an unminified build, a SwiftShader renderer in GPU mode, a banned API
reached, a counter increment executed in an L0 build, or any metric absent that the registry says
the row must carry. It prints its methodology preamble first and then the failure list, truncated
to the first 40. All five final batches pass with zero validation failures.

## 12. Deviations from the specification

1. TypeScript 6.0.3 rather than the latest 7.0.2, and pnpm 10.28.0 rather than 11.21.0. Reasons
   and the argument that neither can affect a measurement are in section 3.
2. `entryTypes` and `buffered` cannot be combined, so observers use
   `observe({ type, buffered: true })`. The specification's spelling throws a `TypeError`.
3. `blocking` is reported with a clipped companion. The mandated formula is primary;
   `blockingClipped` uses each task's overlap with the window and is printed beside it. The two
   genuinely diverge in this data: `blockingClipped` is non-zero in 14 of the 656 published S1 rows
   (up to 65 ms) while `blocking` is non-zero in one (9 ms), so the choice of formula does change
   the number. Neither carries a verdict, since both are 0 at the median in every cell.
4. S1 is published at n=4, not n=5. Both S1 attempts lost rows to a browser crash; round 2 is
   dropped uniformly from `final-s1b` so every cell shares one n. The floor is n-matched to 4, and
   section 2 shows it is nearly flat in n over this range.
5. Step 3 was not run as an independent batch. Step 4 measures all six apps together, and the
   cross-batch rule would have forbidden comparing a separate three-way table against it.
6. The 12-round noise floor covers S1 only. S2 through S7 report point estimates and print
   `NO FLOOR - POINT ESTIMATE ONLY`; the verdicts drawn there rest on effect sizes far outside any
   plausible floor (507x, 100x, exact integer counts) rather than on a measured one.
7. The fan-out and item-count sweeps were not run, so the crossover locus where the pattern delta
   equals the runtime delta was not located; only that the pattern delta is the larger of the two at 30
   consumers and 18,000 items.
8. `scripts/check.mjs`'s source-level assertions are string-level, not AST-level. It enforces
   exactly two `core.toggleShallow` call sites per app and no local array allocation near the toggle.
   The runtime `filterCalls` count is the real check, and it came out at exactly 30 and 1 per action for
   the two variants.
9. Self-paced idle between actions is the quiescence period itself (120 ms), not an additional fixed
   interval. Adding one on top pushes ten actions past the 3000 ms window and flags every self-paced row
   `WINDOW OVERFLOW`, which are the rows the overflow rule substitutes toward.
10. Svelte's `{#each}` anchor text nodes are excluded from the shape hash and reported separately as
    `emptyText`, as template marker comments are. Section 8.
11. `componentRenders` is reported for React only. Solid and Svelte component bodies run once and do
    not re-run on update, so the metric does not exist there; printing 0 would invite the reader to
    conclude they did no work.
12. `MutationObserver` appears in Svelte's L0 bundle but is never constructed. It is inside Svelte's
    `<select>` binding helper and this benchmark uses no `<select>`. The build-time check was narrowed
    from "the string appears" to "an observer watches the document at load". The runtime counter is
    only partial cover: `observersConstructed` is recorded on 660 of 2,862 rows (S3, S4 and S5
    only) and is absent from every S1, S2, S6 and S7 row, so the headline scenario has no runtime
    check. Where it is recorded the value is 1 for all six apps on every one of those 660 rows, which is
    the harness sentinel and no framework extra. S3 covers all three passes; S4 and S5 have no L0M
    pass, so nothing checks that level there.
13. S3 carries no sub-frame latency metric, because it installs no sentinel detector. Its latency
    figure is the whole 4-keystroke span including 160 ms of fixed waiting. Section 6.7.

## 13. Appendix

### 13.1 Verdict machinery

Condition 1 logically implies condition 3: if every value of A exceeds every value of B, every
paired comparison is a win. The conditions are not independent, and exactly one label prints, from
a precedence table that is total over the three. The qualified labels are reason codes under tie,
not siblings of it, so the tie definition in section 1 holds wherever one appears.

Range comparison is quantum-aware. `performance.now()` resolves to 0.1 ms here and the published
values are differences of such timestamps, so they carry float dust: 0.60000038146972656 and
0.59999990463256836 are the same measurement. Condition 1 requires a gap larger than 1e-6 ms
rather than a strict `>`. Without that, a 4.8e-7 ms gap counted as "not overlapping" while a
bit-identical boundary elsewhere counted as overlapping.

Label counts over the 698 verdict rows of the published S1 analysis. Each batch produces its own;
the S2 and S3-S7 batches are dominated by `NO FLOOR`, at 170 and 275 rows.

| Label | count | meaning |
|---|---|---|
| `RATIO UNRELIABLE (denominator at or below absolute floor)` | 375 | the baseline median is 0, so no ratio exists. Despite the label's wording the code tests only for a zero or null denominator, not against the absolute floor |
| `TIE [COUNTS EQUAL OR OVERLAPPING]` | 171 | the integer-count rule's tie |
| `DIFFERENCE` | 62 | all three conditions met |
| `TIE [BELOW NOISE FLOOR - IGNORED PER RULE 10-2]` | 50 | condition 2 failed |
| `NO FLOOR - POINT ESTIMATE ONLY` | 20 | no floor exists for that cell |
| `TIE [RANGES OVERLAP]` | 12 | condition 1 failed |
| `TIE [INCONSISTENT ADVANTAGE - NOT USABLE]` | 8 | condition 3 failed |

`NO FLOOR` dominates S2 through S7, where the noise batch measured nothing at all, but it also
appears 20 times inside S1: the noise batch ran only the `action` and `noop` control kinds, so
S1's `mountOnly` and `toggleOnly` cells have no floor either.

### 13.2 Raw values

The analyzer's per-batch output gives, for every app, cell and metric, the n, median, baseline
ratio, raw min..max and MAD. It does not print per-run arrays; the individual values live in
`bench/results/runs.jsonl`, which is the only place the full distributions can be recovered from.

The requirement that a median never appear without its range is met in the per-app comparison
tables that carry the verdicts (sections 6.2, 6.3, 6.6) but not everywhere: the floor table in
section 2, the `actionSequenceMs` table in section 6.5, and the S4, S5 and S7 tables print medians
without intervals, and the S1 cross-framework table prints the word "disjoint" rather than the
interval it summarizes. Where a range would change the reading it is given in the surrounding
prose instead, and the analyzer output has all of them.
