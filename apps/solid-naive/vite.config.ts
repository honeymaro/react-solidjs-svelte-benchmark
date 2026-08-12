import { defineConfig } from "vite";
import solid from "vite-plugin-solid";

// Same two-build scheme as every other app. Note that vite-plugin-solid transforms JSX with
// Babel while plugin-react uses Oxc and Svelte uses its own compiler: bundler and minifier
// are shared across all six apps, the JSX/TS transform is not, and that is recorded in
// README.md's "not measured" list.
export default defineConfig(({ mode }) => {
  const isBuild = mode === "l0" || mode === "l1";
  const level = mode === "l1" ? 1 : 0;
  const diagnostic = process.env["BENCH_DIAGNOSTIC"] === "1";
  const root = diagnostic ? "dist-diagnostic" : "dist";
  return {
    base: isBuild ? `/${mode}/` : "/",
    define: { __BENCH_LEVEL__: String(level) },
    plugins: [solid()],
    build: {
      outDir: isBuild ? `${root}/${mode}` : root,
      emptyOutDir: true,
      modulePreload: { polyfill: false },
      ...(diagnostic ? { minify: false as const } : {}),
    },
    preview: {
      host: "127.0.0.1",
      port: Number(process.env["BENCH_PORT"] ?? (diagnostic ? 4313 : 4303)),
      strictPort: true,
      allowedHosts: [".localhost"],
    },
  };
});
