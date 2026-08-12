#!/usr/bin/env node
// Reclaims leftover browsers and preview servers. An aborted run's processes contend for
// CPU and silently contaminate the next measurement.
//
// Called by run.mjs BEFORE Playwright starts (globalSetup runs after webServer, so setup
// must never touch ports) and by globalTeardown afterwards.
import { execFileSync } from "node:child_process";

const PORTS = [4301, 4302, 4303, 4304, 4305, 4306, 4311, 4312, 4313, 4314, 4315, 4316];

function sh(cmd, args) {
  try {
    return execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return "";
  }
}

function pidsOnPorts() {
  const out = sh("netstat", ["-ano", "-p", "TCP"]);
  const pids = new Set();
  for (const line of out.split("\n")) {
    const m = line.match(/:(\d+)\s+\S+\s+LISTENING\s+(\d+)/);
    if (m && PORTS.includes(Number(m[1]))) pids.add(Number(m[2]));
  }
  return [...pids];
}

function killPid(pid) {
  sh("taskkill", ["/PID", String(pid), "/T", "/F"]);
}

export function cleanupBrowsers() {
  // Only the benchmark's own browser processes: they carry --remote-debugging-pipe or a
  // playwright user-data-dir, so a developer's own Chrome is not touched.
  const out = sh("powershell", [
    "-NoProfile",
    "-Command",
    "Get-CimInstance Win32_Process -Filter \"name='chrome.exe'\" | Select-Object ProcessId,CommandLine | ConvertTo-Json -Compress",
  ]);
  const killed = [];
  try {
    const parsed = JSON.parse(out || "[]");
    const list = Array.isArray(parsed) ? parsed : [parsed];
    for (const p of list) {
      const cmd = p?.CommandLine ?? "";
      if (!cmd.includes("playwright") && !cmd.includes("--remote-debugging-pipe")) continue;
      killPid(p.ProcessId);
      killed.push(p.ProcessId);
    }
  } catch {
    /* no chrome processes */
  }
  return killed;
}

export function cleanupPorts() {
  const pids = pidsOnPorts();
  for (const pid of pids) killPid(pid);
  return pids;
}

if (import.meta.filename === process.argv[1]) {
  const args = process.argv.slice(2);
  const doPorts = args.includes("--ports") || args.length === 0;
  const doBrowsers = args.includes("--browsers") || args.length === 0;
  const result = { browsers: [], ports: [] };
  if (doBrowsers) result.browsers = cleanupBrowsers();
  if (doPorts) result.ports = cleanupPorts();
  process.stdout.write(
    `cleanup: browsers=${JSON.stringify(result.browsers)} portOwners=${JSON.stringify(result.ports)}\n`,
  );
}
