import { cleanupBrowsers, cleanupPorts } from "./cleanup.mjs";

/** Teardown owns the full cleanup, including ports. */
export default async function globalTeardown(): Promise<void> {
  const browsers = cleanupBrowsers();
  const ports = cleanupPorts();
  process.stdout.write(
    `[globalTeardown] browsers=${JSON.stringify(browsers)} portOwners=${JSON.stringify(ports)}\n`,
  );
}
