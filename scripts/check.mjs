#!/usr/bin/env node
// Pre-batch invariants. A wrong number is worse than no number, so these run before every
// batch and fail loudly.
//
// Honest limitation, recorded here rather than implied: the toggle-call-site and
// JSX-call-site checks below are STRING-LEVEL whitelists, not AST checks. The plan calls
// for oxc-parser and svelte/compiler ASTs; until those are wired in, the runtime `anomaly`
// flag on filterCalls is the real check, and that is stated in README.md.
import { readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { join, resolve, extname } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const failures = [];
const notes = [];

function fail(msg) {
  failures.push(msg);
}

function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry === "dist" || entry === "dist-diagnostic") continue;
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

const APP_NAMES = readdirSync(join(ROOT, "apps")).filter((d) =>
  statSync(join(ROOT, "apps", d)).isDirectory(),
);

// 1. core imports no framework.
const coreFiles = walk(join(ROOT, "packages", "core", "src"));
for (const f of coreFiles) {
  const src = readFileSync(f, "utf8");
  for (const fw of ["react", "react-dom", "solid-js", "svelte"]) {
    if (new RegExp(`from ["']${fw}`).test(src)) fail(`core imports a framework: ${f} -> ${fw}`);
  }
}

// 2. app dependencies are the framework plus @bench/core only. devDependencies are
//    whitelisted, because vite, the framework plugin, typescript and @types/* are needed to
//    build and type-check at all.
const ALLOWED_DEPS = new Set([
  "@bench/core",
  "react",
  "react-dom",
  "solid-js",
  "svelte",
]);
const BANNED_SUBSTRINGS = ["zustand", "redux", "mobx", "jotai", "valtio", "nanostores", "virtual", "tanstack"];
const versions = new Map();
for (const app of APP_NAMES) {
  const pkgPath = join(ROOT, "apps", app, "package.json");
  if (!existsSync(pkgPath)) continue;
  const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
  for (const dep of Object.keys(pkg.dependencies ?? {})) {
    if (!ALLOWED_DEPS.has(dep)) fail(`${app}: forbidden dependency "${dep}"`);
    for (const bad of BANNED_SUBSTRINGS) {
      if (dep.includes(bad)) fail(`${app}: external state/virtualization dependency "${dep}"`);
    }
  }
  for (const [dep, version] of Object.entries({ ...pkg.dependencies, ...pkg.devDependencies })) {
    if (dep === "@bench/core") continue;
    if (/[\^~><*]/.test(version)) fail(`${app}: ${dep} is not pinned exactly ("${version}")`);
    const seen = versions.get(dep);
    if (seen !== undefined && seen !== version) {
      fail(`version sets differ across apps: ${dep} is "${seen}" and "${version}"`);
    }
    versions.set(dep, version);
  }
}

// 3. no baseUrl in any tsconfig; jsx is per app, never in the shared base.
for (const f of walk(ROOT).filter((p) => /tsconfig[^\\/]*\.json$/.test(p))) {
  const src = readFileSync(f, "utf8");
  if (/"baseUrl"/.test(src)) fail(`baseUrl present (TS 6 raises TS5101): ${f}`);
  if (f.endsWith("tsconfig.base.json") && /"jsx"/.test(src)) {
    fail("jsx must be per app, never in tsconfig.base.json: a shared setting type-checks Solid against React's JSX types at exit 0");
  }
}

// 4. modulePreload.polyfill must be off: the polyfill installs a document-wide
//    MutationObserver in the measured page.
for (const app of APP_NAMES) {
  const cfg = join(ROOT, "apps", app, "vite.config.ts");
  if (!existsSync(cfg)) continue;
  const src = readFileSync(cfg, "utf8");
  if (!/modulePreload:\s*\{\s*polyfill:\s*false/.test(src)) {
    fail(`${app}: build.modulePreload.polyfill must be false`);
  }
}

// 5. no tail/head truncation anywhere in the harness scripts.
const SELF = resolve(import.meta.filename);
for (const f of [...walk(join(ROOT, "bench")), ...walk(join(ROOT, "scripts"))]) {
  if (![".mjs", ".ts", ".js"].includes(extname(f))) continue;
  if (resolve(f) === SELF) continue; // this file defines the patterns, so it matches itself
  const src = readFileSync(f, "utf8");
  if (/\|\s*(tail|head)\b/.test(src) || /Select-Object\s+-First/.test(src)) {
    fail(`output truncation in ${f}: a truncated log hides the failure cause`);
  }
}

// 6. the L0 bundle must contain no core counter identifier and no MutationObserver.
//    The mergedActions timestamp comparison is exempt by name (it is not an increment).
const COUNTER_NAMES = ["filterCalls", "predicateCalls", "itemAccessorCalls", "searchCalls", "computeWindowCalls"];
let checkedBundles = 0;
for (const app of APP_NAMES) {
  const assets = join(ROOT, "apps", app, "dist", "l0", "assets");
  if (!existsSync(assets)) continue;
  for (const file of readdirSync(assets).filter((f) => f.endsWith(".js"))) {
    checkedBundles++;
    const src = readFileSync(join(assets, file), "utf8");
    for (const name of COUNTER_NAMES) {
      if (src.includes(name)) fail(`${app}/l0/${file}: counter identifier "${name}" survived in the time build`);
    }
    // The invariant is that no observer WATCHES THE DOCUMENT at load, which is what Vite's
    // modulePreload polyfill does and what would add per-app-varying record allocation to every
    // published time. A bare textual occurrence is not the same thing: Svelte's <select> binding
    // helper contains one that is only constructed for a <select> element, and this benchmark
    // uses none - so it is present in the chunk and never runs. The runtime construction count
    // recorded in every row is the check that actually settles it.
    if (/new MutationObserver\([^)]*\)\.observe\(document\b/.test(src)) {
      fail(`${app}/l0/${file}: a document-wide MutationObserver is installed at load`);
    }
  }
}
if (checkedBundles === 0) notes.push("no built L0 bundles yet: run pnpm build first for the bundle checks");

// 7. The S1 toggle goes through the mandated core operation and nothing else. Shape-agnostic
//    so it works for TSX, Solid JSX and .svelte.ts alike: exactly two call sites per app,
//    one in toggle and one in the toggle-only control, and no hand-rolled array copy in the
//    app's own toggle code.
for (const app of APP_NAMES) {
  const files = walk(join(ROOT, "apps", app, "src"));
  if (files.length === 0) continue;
  let toggleCalls = 0;
  const offenders = [];
  for (const f of files) {
    if (![".ts", ".tsx", ".svelte"].includes(extname(f))) continue;
    const src = readFileSync(f, "utf8");
    toggleCalls += (src.match(/core\.toggleShallow\s*\(/g) ?? []).length;
    // A hand-rolled copy in app code would make the toggle strategy a per-app variable,
    // which is exactly what moving it into core removes.
    for (const line of src.split("\n")) {
      if (!/toggle/i.test(line)) continue;
      if (/\.slice\(|\.map\(|Array\.from|\[\s*\.\.\./.test(line)) offenders.push(line.trim());
    }
  }
  if (toggleCalls !== 2) {
    fail(`${app}: expected exactly 2 core.toggleShallow call sites (toggle + toggleDiscard), found ${toggleCalls}`);
  }
  for (const line of offenders) fail(`${app}: app-side array allocation near a toggle: ${line}`);
}

// 8. English-only: no non-ASCII in source, comments, or documents.
for (const f of [join(ROOT, "README.md"), ...walk(join(ROOT, "packages")), ...walk(join(ROOT, "apps")), ...walk(join(ROOT, "bench")), ...walk(join(ROOT, "scripts"))]) {
  if (!existsSync(f)) continue;
  if (![".ts", ".tsx", ".mjs", ".js", ".json", ".html", ".svelte", ".md"].includes(extname(f))) continue;
  const src = readFileSync(f, "utf8");
  const bad = src.match(/[^\x00-\x7F]/);
  if (bad !== null) fail(`non-ASCII character in ${f} (English-only): ${JSON.stringify(bad[0])}`);
}

// 9. banned phrasing in README.md.
const report = join(ROOT, "README.md");
if (existsSync(report)) {
  const src = readFileSync(report, "utf8").toLowerCase();
  for (const phrase of ["statistically significant", "no statistical difference", "not significant", "significant difference"]) {
    if (src.includes(phrase)) fail(`README.md contains banned phrasing: "${phrase}" (no significance test is run)`);
  }
}

for (const n of notes) process.stdout.write(`note: ${n}\n`);
if (failures.length > 0) {
  process.stderr.write(`\ncheck failed (${failures.length}):\n`);
  for (const f of failures) process.stderr.write(`  - ${f}\n`);
  process.exit(1);
}
process.stdout.write(`check ok (${APP_NAMES.length} apps, ${checkedBundles} L0 bundles scanned)\n`);
