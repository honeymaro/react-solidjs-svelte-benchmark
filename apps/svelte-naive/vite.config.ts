import { defineConfig } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";

export default defineConfig(({ mode }) => {
  const isBuild = mode === "l0" || mode === "l1";
  const level = mode === "l1" ? 1 : 0;
  const diagnostic = process.env["BENCH_DIAGNOSTIC"] === "1";
  const root = diagnostic ? "dist-diagnostic" : "dist";
  return {
    base: isBuild ? `/${mode}/` : "/",
    define: { __BENCH_LEVEL__: String(level) },
    plugins: [svelte()],
    build: {
      outDir: isBuild ? `${root}/${mode}` : root,
      emptyOutDir: true,
      modulePreload: { polyfill: false },
      ...(diagnostic ? { minify: false as const } : {}),
    },
    preview: {
      host: "127.0.0.1",
      port: Number(process.env["BENCH_PORT"] ?? (diagnostic ? 4315 : 4305)),
      strictPort: true,
      allowedHosts: [".localhost"],
    },
  };
});
