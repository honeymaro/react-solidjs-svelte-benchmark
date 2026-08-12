#!/usr/bin/env node
// The batch entry point. It mints the batchId (the log filename depends on it, and the
// earliest failures happen before globalSetup runs), reclaims stale browsers and ports
// BEFORE Playwright starts its webServers, writes the build manifest, then spawns
// Playwright with piped stdio and tees both streams to console and the log file.
//
// Nothing here or anywhere else pipes output through tail/head: in a long batch the
// failure cause is exactly what gets truncated.
import { spawn } from "node:child_process";
import { createWriteStream, mkdirSync, writeFileSync, readdirSync, existsSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve, join } from "node:path";
import { cleanupBrowsers, cleanupPorts } from "./cleanup.mjs";

const BENCH = import.meta.dirname;
const ROOT = resolve(BENCH, "..");
const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const value = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback;
};

const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const batchId = value("batch", `batch-${stamp}`);

mkdirSync(join(BENCH, "logs"), { recursive: true });
mkdirSync(join(BENCH, "results"), { recursive: true });

const env = { ...process.env, BENCH_BATCH_ID: batchId };
if (flag("smoke")) {
  env.BENCH_ROUNDS = "1";
  env.BENCH_SCENARIOS = env.BENCH_SCENARIOS ?? "s1";
}
if (flag("noise")) {
  env.BENCH_ROUNDS = value("rounds", "12");
  env.BENCH_NOISE = "1";
}
if (args.includes("--rounds")) env.BENCH_ROUNDS = value("rounds", "5");
if (args.includes("--apps")) env.BENCH_APPS = value("apps", "");
if (args.includes("--scenarios")) env.BENCH_SCENARIOS = value("scenarios", "");
if (args.includes("--scope")) env.BENCH_SCOPE = value("scope", "headline");
if (args.includes("--gpu")) env.BENCH_GPU = value("gpu", "gpu");

// ---- pre-batch cleanup (globalSetup must never touch ports) ----------------
const killedBrowsers = cleanupBrowsers();
const killedPorts = cleanupPorts();

// ---- build manifest: the only way to confirm afterwards which build was measured ----
function manifest() {
  const appsDir = join(ROOT, "apps");
  const out = { batchId, createdAt: new Date().toISOString(), apps: {} };
  if (!existsSync(appsDir)) return out;
  for (const app of readdirSync(appsDir)) {
    for (const level of ["l0", "l1"]) {
      const assets = join(appsDir, app, "dist", level, "assets");
      if (!existsSync(assets)) continue;
      const files = readdirSync(assets).filter((f) => f.endsWith(".js"));
      out.apps[`${app}/${level}`] = files.map((f) => ({
        file: f,
        sha256: createHash("sha256").update(readFileSync(join(assets, f))).digest("hex").slice(0, 16),
      }));
    }
  }
  // The shared core's source hash: identical source in every app by construction, and
  // recorded so a later batch can be compared against this one.
  const coreDir = join(ROOT, "packages", "core", "src");
  if (existsSync(coreDir)) {
    const h = createHash("sha256");
    for (const f of readdirSync(coreDir).sort()) h.update(readFileSync(join(coreDir, f)));
    out.coreSourceHash = h.digest("hex").slice(0, 16);
  }
  return out;
}
const manifestPath = join(BENCH, "results", `manifest-${batchId}.json`);
writeFileSync(manifestPath, JSON.stringify(manifest(), null, 2), "utf8");

const logPath = join(BENCH, "logs", `${batchId}.log`);
const log = createWriteStream(logPath, { flags: "a" });
const header = [
  `batchId=${batchId}`,
  `node=${process.version}`,
  `gpuMode=${env.BENCH_GPU ?? "gpu"}`,
  `rounds=${env.BENCH_ROUNDS ?? "5"}`,
  `scope=${env.BENCH_SCOPE ?? "headline"}`,
  `apps=${env.BENCH_APPS ?? "(all built)"}`,
  `reclaimedBrowsers=${JSON.stringify(killedBrowsers)}`,
  `reclaimedPortOwners=${JSON.stringify(killedPorts)}`,
  `manifest=${manifestPath}`,
  "",
].join("\n");
process.stdout.write(header);
log.write(header);

// Spawn the Playwright CLI with node directly rather than through pnpm and a shell. Two reasons:
// the grep alternation contains pipe characters that cmd.exe would read as command pipes, and
// Node 24 refuses to spawn a .cmd shim without a shell (EINVAL).
const pwCli = join(ROOT, "node_modules", "@playwright", "test", "cli.js");
if (!existsSync(pwCli)) throw new Error(`playwright cli not found at ${pwCli}`);
const pwArgs = [pwCli, "test", "-c", join(BENCH, "playwright.config.ts")];
const grep = env.BENCH_SCENARIOS;
if (grep) {
  pwArgs.push("--grep", `(${grep.split(",").map((s) => s.trim().toUpperCase()).join("|")})`);
}

const child = spawn(process.execPath, pwArgs, {
  cwd: ROOT,
  env,
  stdio: ["ignore", "pipe", "pipe"],
  shell: false,
});
child.stdout.on("data", (d) => {
  process.stdout.write(d);
  log.write(d);
});
child.stderr.on("data", (d) => {
  process.stderr.write(d);
  log.write(d);
});
child.on("exit", (code) => {
  const footer = `\nexit=${code} log=${logPath}\n`;
  process.stdout.write(footer);
  log.write(footer);
  log.end();
  process.exit(code ?? 1);
});
