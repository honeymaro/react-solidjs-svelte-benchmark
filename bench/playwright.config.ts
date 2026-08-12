import { defineConfig, chromium } from "@playwright/test";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { APPS, NOISE_APP } from "./apps.js";

const ROOT = resolve(import.meta.dirname, "..");
const diagnostic = process.env["BENCH_DIAGNOSTIC"] === "1";
const noise = process.env["BENCH_NOISE"] === "1";
const distDir = diagnostic ? "dist-diagnostic" : "dist";

// Only start servers for apps that have actually been built. The ladder adds apps one
// step at a time, and a missing dist must fail loudly at the app level rather than make
// the whole batch unstartable.
const built = APPS.filter((a) => existsSync(resolve(ROOT, "apps", a.name, distDir, "l0", "index.html")));

const gpuMode = process.env["BENCH_GPU"] ?? "gpu";

// Both renderer modes run the SAME binary with an explicitly passed executablePath:
// Playwright's `headless: true` selects chromium-headless-shell, a different executable,
// and executablePath() reports the full-chromium path even then, so an implicit assertion
// would be unfalsifiable.
const gpuArgs = ["--ignore-gpu-blocklist", "--enable-gpu-rasterization"];
const swiftshaderArgs = [
  "--headless=new",
  "--use-gl=angle",
  "--use-angle=swiftshader",
  "--disable-gpu-compositing",
];

export default defineConfig({
  testDir: import.meta.dirname,
  testMatch: /s[1-7]\.spec\.ts/,
  timeout: 15 * 60 * 1000,
  expect: { timeout: 30_000 },
  // Parallel execution contaminates measurement. No describe.serial: sequential execution
  // is already guaranteed, while serial mode would abort every remaining test after one
  // failure and leave the batch incomplete without saying so.
  workers: 1,
  fullyParallel: false,
  retries: 0,
  reporter: [["list"], ["json", { outputFile: resolve(import.meta.dirname, "logs", "last-run.json") }]],
  globalSetup: resolve(import.meta.dirname, "globalSetup.ts"),
  globalTeardown: resolve(import.meta.dirname, "globalTeardown.ts"),
  use: {
    headless: false,
    launchOptions: {
      executablePath: chromium.executablePath(),
      args: gpuMode === "swiftshader" ? swiftshaderArgs : gpuArgs,
    },
  },
  // In noise mode one app's dist is served on all six ports, so every position runs
  // provably identical bytes while the batch keeps its real shape.
  webServer: (noise
    ? APPS.map((slot) => ({ name: NOISE_APP, port: slot.port, diagnosticPort: slot.diagnosticPort }))
    : built.map((a) => ({ name: a.name, port: a.port, diagnosticPort: a.diagnosticPort }))
  ).map((entry) => {
    const port = diagnostic ? entry.diagnosticPort : entry.port;
    return {
      // The port comes from bench/apps.ts, the single registry the plan defines for it, and
      // reaches vite through BENCH_PORT. --strictPort plus reuseExistingServer:false means a
      // stale server fails the run instead of being measured silently.
      command: `pnpm --filter @bench/${entry.name} run preview`,
      env: { BENCH_PORT: String(port) },
      url: `http://127.0.0.1:${port}/l0/index.html`,
      cwd: ROOT,
      // A stale server must fail the run, not be measured silently.
      reuseExistingServer: false,
      stdout: "pipe" as const,
      stderr: "pipe" as const,
      timeout: 120_000,
    };
  }),
});
