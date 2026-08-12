import { cleanupBrowsers } from "./cleanup.mjs";

/**
 * webServer starts BEFORE globalSetup, so setup must clean browsers only and never touch
 * ports - killing a port here would kill the servers Playwright just started.
 *
 * batchId is minted by run.mjs, not here: the log filename depends on it and the earliest
 * failures happen before globalSetup runs.
 */
export default async function globalSetup(): Promise<void> {
  const killed = cleanupBrowsers();
  const batchId = process.env["BENCH_BATCH_ID"] ?? "(unset)";
  process.stdout.write(
    `[globalSetup] batchId=${batchId} stale browsers reclaimed=${JSON.stringify(killed)}\n`,
  );
}
