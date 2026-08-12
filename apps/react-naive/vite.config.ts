import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Two builds per app, differing only in the instrumentation level define:
//   l0 = time build   (every counter increment is eliminated as dead code)
//   l1 = count build  (counters live)
// Both are emitted into dist/<mode> and served by ONE preview server, so the pair is
// selected by URL path rather than by a second server.
//
// modulePreload.polyfill must stay false: the polyfill installs a document-wide
// MutationObserver in the measured page, which would add per-app-varying record
// allocation to every published time.
export default defineConfig(({ mode }) => {
  const isBuild = mode === "l0" || mode === "l1";
  const level = mode === "l1" ? 1 : 0;
  const diagnostic = process.env["BENCH_DIAGNOSTIC"] === "1";
  const root = diagnostic ? "dist-diagnostic" : "dist";
  return {
    // During a build, base is the level subdirectory so the emitted asset URLs resolve
    // when ONE preview server serves the whole dist as its root. Preview itself runs with
    // mode "production", where base must stay "/".
    base: isBuild ? `/${mode}/` : "/",
    define: { __BENCH_LEVEL__: String(level) },
    plugins: [react()],
    build: {
      outDir: isBuild ? `${root}/${mode}` : root,
      emptyOutDir: true,
      modulePreload: { polyfill: false },
      ...(diagnostic ? { minify: false as const } : {}),
    },
    preview: {
      host: "127.0.0.1",
      // The port comes from bench/apps.ts, the single registry for it, via BENCH_PORT.
      // Passing it as a CLI argument through `pnpm run -- --port` does not work: pnpm
      // forwards the literal `--`, vite ignores it, and every server binds the default.
      port: Number(process.env["BENCH_PORT"] ?? (diagnostic ? 4311 : 4301)),
      strictPort: true,
      allowedHosts: [".localhost"],
    },
  };
});
