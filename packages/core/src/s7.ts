/**
 * S7 leak probe. Everything stays inside the page: a Node-side WeakRef of a page object is
 * impossible, and any handle obtained through evaluateHandle would itself retain the object and
 * guarantee a false "leak" verdict. Only the boolean crosses the CDP boundary.
 *
 * The sentinel is a plain JS object, not a DOM node: Blink's InspectorDOMAgent retains nodes
 * pushed to the frontend with strong Oilpan references, which would manufacture the leak the
 * probe is looking for.
 *
 * `deref()` pins its target until the end of the current microtask checkpoint, so the harness
 * must deref in a LATER task than the forced collection.
 */
let ref: WeakRef<object> | null = null;
let finalized = false;
let registry: FinalizationRegistry<string> | null = null;

export function installSentinel(host: Element): void {
  const sentinel = { tag: "s7-sentinel", payload: new Array<number>(1024).fill(7) };
  ref = new WeakRef(sentinel);
  finalized = false;
  if (typeof FinalizationRegistry === "function") {
    registry = new FinalizationRegistry<string>(() => {
      finalized = true;
    });
    registry.register(sentinel, "s7");
  }
  // Attach it to the subtree under test so a retained subtree retains the sentinel too.
  (host as Element & { __s7?: unknown }).__s7 = sentinel;
}

export function dropSentinelHostRef(host: Element): void {
  delete (host as Element & { __s7?: unknown }).__s7;
}

/** True when the sentinel has been collected. Read in a later task than the collection. */
export function sentinelCollected(): boolean {
  if (ref === null) return false;
  return ref.deref() === undefined;
}

/** Corroboration only: FinalizationRegistry callbacks are not guaranteed to run. */
export function sentinelFinalized(): boolean {
  return finalized;
}

export function resetSentinel(): void {
  ref = null;
  finalized = false;
  registry = null;
}
