export type Framework = "react" | "solid" | "svelte";
export type Variant = "naive" | "tuned";

export interface AppEntry {
  /** Literal directory name; also the `app` field in JSONL and the BENCH_APPS token. */
  readonly name: string;
  readonly framework: Framework;
  readonly variant: Variant;
  readonly port: number;
  readonly diagnosticPort: number;
  /** Distinct hostnames so Chromium does not share one renderer across apps. */
  readonly host: string;
}

export const APPS: readonly AppEntry[] = [
  { name: "react-naive", framework: "react", variant: "naive", port: 4301, diagnosticPort: 4311, host: "app1.localhost" },
  { name: "react-tuned", framework: "react", variant: "tuned", port: 4302, diagnosticPort: 4312, host: "app2.localhost" },
  { name: "solid-naive", framework: "solid", variant: "naive", port: 4303, diagnosticPort: 4313, host: "app3.localhost" },
  { name: "solid-tuned", framework: "solid", variant: "tuned", port: 4304, diagnosticPort: 4314, host: "app4.localhost" },
  { name: "svelte-naive", framework: "svelte", variant: "naive", port: 4305, diagnosticPort: 4315, host: "app5.localhost" },
  { name: "svelte-tuned", framework: "svelte", variant: "tuned", port: 4306, diagnosticPort: 4316, host: "app6.localhost" },
];

/** The baseline. Every ratio is relative to this app inside the same batch. */
export const BASELINE = "react-naive";

/** The app whose bytes fill every position in the noise batch. */
export const NOISE_APP = "react-naive";

/**
 * Apps that exist on disk right now. The ladder adds them one step at a time.
 *
 * In noise mode every position runs the SAME app's dist, served on all six hostnames, so
 * the batch has real batch shape (six preview servers, rotation, washouts, all passes)
 * with provably identical code. Any spread it shows is harness and machine drift, not a
 * between-app difference.
 */
export function presentApps(): readonly AppEntry[] {
  if (process.env["BENCH_NOISE"] === "1") {
    const template = APPS.find((a) => a.name === NOISE_APP)!;
    return APPS.map((slot) => ({
      ...template,
      port: slot.port,
      diagnosticPort: slot.diagnosticPort,
      host: slot.host,
    }));
  }
  const filter = process.env["BENCH_APPS"];
  const names = filter ? filter.split(",").map((s) => s.trim()) : null;
  return APPS.filter((a) => (names === null ? true : names.includes(a.name)));
}

export function appUrl(app: AppEntry, build: "l0" | "l1", query: Record<string, string>): string {
  const diagnostic = process.env["BENCH_DIAGNOSTIC"] === "1";
  const port = diagnostic ? app.diagnosticPort : app.port;
  const search = new URLSearchParams(query).toString();
  return `http://${app.host}:${port}/${build}/?${search}`;
}
