// Build-time instrumentation level, injected by each app's Vite config as a literal.
// 0 = time build (L0): every counter increment is eliminated as dead code.
// 1 = count build (L1): counters live.
declare const __BENCH_LEVEL__: number;
