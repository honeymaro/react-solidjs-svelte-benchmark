/**
 * The page-side instrumentation payload, injected with addInitScript before any
 * framework code. It is byte-identical for every app, so the driving code is not a
 * variable between them.
 *
 * Contents:
 *   - the always-on bans (performance.memory, Worker, SharedWorker, OffscreenCanvas,
 *     transferControlToOffscreen), with the accessing frame attributed from the stack;
 *   - longtask and long-animation-frame observers, constructed correctly (options belong
 *     to observe(), and `buffered` is legal only with `type`);
 *   - the DOM-op counters (L1 only), covering the six the requirements name plus an
 *     extended set;
 *   - the action driver, which owns the fixed wall-clock schedule and both latency
 *     detectors so neither is a per-app choice.
 */
export const INIT_SCRIPT = String.raw`
(() => {
  const q = new URLSearchParams(location.search);
  const H = {
    level: q.get("level") || "L0",
    detector: q.get("detector") || "none",
    observerAttached: q.get("observerAttached") === "1",
    countDom: q.get("countDom") === "1",
    longtasks: [],
    loafs: [],
    dom: Object.create(null),
    violations: [],
    supported: [],
    lastFrameTs: 0,
    refreshSamples: [],
  };
  window.__BENCH_H__ = H;

  // ---- bans -----------------------------------------------------------------
  function attribute() {
    const stack = new Error().stack || "";
    return stack.split("\n").slice(2, 5).join(" | ");
  }
  function ban(name, install) {
    try { install(); } catch (e) { H.violations.push({ name: name, error: String(e) }); }
  }
  ban("performance.memory", () => {
    Object.defineProperty(Performance.prototype, "memory", {
      configurable: true,
      enumerable: true,
      get() {
        H.violations.push({ name: "performance.memory", where: attribute() });
        throw new Error("BENCH: performance.memory is banned (rule 5-1)");
      },
    });
  });
  for (const key of ["Worker", "SharedWorker", "OffscreenCanvas"]) {
    if (typeof window[key] === "function") {
      ban(key, () => {
        window[key] = function () {
          H.violations.push({ name: key, where: attribute() });
          throw new Error("BENCH: " + key + " is banned");
        };
      });
    }
  }
  if (typeof HTMLCanvasElement !== "undefined" &&
      HTMLCanvasElement.prototype.transferControlToOffscreen) {
    ban("transferControlToOffscreen", () => {
      HTMLCanvasElement.prototype.transferControlToOffscreen = function () {
        H.violations.push({ name: "transferControlToOffscreen", where: attribute() });
        throw new Error("BENCH: transferControlToOffscreen is banned");
      };
    });
  }

  // Count MutationObserver constructions so a framework that installs one is a reported finding
  // rather than an invisible tax on the timed pass. The harness's own sentinel observer is
  // counted too and subtracted by the analyzer.
  H.observersConstructed = 0;
  if (typeof MutationObserver === "function") {
    const NativeMO = MutationObserver;
    const Wrapped = function (cb) {
      H.observersConstructed++;
      return new NativeMO(cb);
    };
    Wrapped.prototype = NativeMO.prototype;
    window.MutationObserver = Wrapped;
  }

  // ---- performance observers ------------------------------------------------
  H.supported = (PerformanceObserver.supportedEntryTypes || []).slice();
  function observe(type, sink) {
    if (!H.supported.includes(type)) return;
    try {
      const po = new PerformanceObserver((list) => {
        for (const e of list.getEntries()) sink.push(e.toJSON ? e.toJSON() : e);
      });
      po.observe({ type: type, buffered: true });
    } catch (e) {
      H.violations.push({ name: "observe:" + type, error: String(e) });
    }
  }
  observe("longtask", H.longtasks);
  observe("long-animation-frame", H.loafs);

  // ---- DOM-op counters (L1 only) -------------------------------------------
  function inc(name) { H.dom[name] = (H.dom[name] || 0) + 1; }
  H.resetDom = () => { for (const k of Object.keys(H.dom)) delete H.dom[k]; };
  H.readDom = () => Object.assign({}, H.dom);

  if (H.countDom) {
    const wrapMethod = (obj, name, label) => {
      if (!obj || typeof obj[name] !== "function") return;
      const orig = obj[name];
      obj[name] = function () { inc(label); return orig.apply(this, arguments); };
    };
    const wrapSetter = (obj, name, label) => {
      if (!obj) return;
      const d = Object.getOwnPropertyDescriptor(obj, name);
      if (!d || typeof d.set !== "function") return;
      Object.defineProperty(obj, name, {
        configurable: true,
        enumerable: d.enumerable,
        get: d.get,
        set(v) { inc(label); return d.set.call(this, v); },
      });
    };
    // The six the requirements name.
    wrapMethod(Document.prototype, "createElement", "createElement");
    wrapMethod(Node.prototype, "appendChild", "appendChild");
    wrapMethod(Element.prototype, "setAttribute", "setAttribute");
    for (const proto of [Document.prototype, Element.prototype, DocumentFragment.prototype]) {
      wrapMethod(proto, "querySelector", "querySelector");
      wrapMethod(proto, "querySelectorAll", "querySelectorAll");
    }
    wrapMethod(window, "getComputedStyle", "getComputedStyle");
    // Extended set. Svelte and Solid materialize subtrees by parsing one template and
    // cloning it, and insert with ChildNode.before, so the six above can be near zero for
    // reasons unrelated to work done; these disambiguate.
    wrapMethod(Document.prototype, "createTextNode", "createTextNode");
    wrapMethod(Document.prototype, "createComment", "createComment");
    wrapMethod(Document.prototype, "importNode", "importNode");
    wrapMethod(Node.prototype, "cloneNode", "cloneNode");
    wrapMethod(Node.prototype, "insertBefore", "insertBefore");
    wrapMethod(Node.prototype, "replaceChild", "replaceChild");
    wrapMethod(Node.prototype, "removeChild", "removeChild");
    for (const name of ["before", "after", "replaceWith", "remove"]) {
      wrapMethod(Element.prototype, name, "childNode." + name);
      wrapMethod(CharacterData.prototype, name, "childNode." + name);
    }
    for (const name of ["append", "prepend", "replaceChildren"]) {
      wrapMethod(Element.prototype, name, "parentNode." + name);
    }
    if (Element.prototype.moveBefore) wrapMethod(Element.prototype, "moveBefore", "moveBefore");
    wrapMethod(Element.prototype, "removeAttribute", "removeAttribute");
    wrapMethod(Element.prototype, "setAttributeNS", "setAttributeNS");
    wrapMethod(Element.prototype, "insertAdjacentHTML", "insertAdjacentHTML");
    if (Element.prototype.setHTMLUnsafe) wrapMethod(Element.prototype, "setHTMLUnsafe", "setHTMLUnsafe");
    wrapSetter(Element.prototype, "innerHTML", "innerHTML");
    // nodeValue is the API React and Svelte actually use for text updates; textContent
    // and CharacterData.data alone would report zero text work for two of three.
    wrapSetter(Node.prototype, "nodeValue", "nodeValue");
    wrapSetter(Node.prototype, "textContent", "textContent");
    wrapSetter(CharacterData.prototype, "data", "characterData.data");
    wrapSetter(Element.prototype, "className", "className");
    wrapSetter(Element.prototype, "id", "id");
    wrapSetter(HTMLInputElement.prototype, "value", "value");
  }

  // ---- helpers -------------------------------------------------------------
  const now = () => performance.now();
  const raf = () => new Promise((r) => requestAnimationFrame(r));
  const delay = (ms) => new Promise((r) => setTimeout(r, ms));

  H.measureRefresh = async (frames) => {
    const stamps = [];
    for (let i = 0; i < frames; i++) stamps.push(await raf());
    const deltas = [];
    for (let i = 1; i < stamps.length; i++) deltas.push(stamps[i] - stamps[i - 1]);
    deltas.sort((a, b) => a - b);
    const median = deltas.length ? deltas[Math.floor(deltas.length / 2)] : 0;
    return { medianDelta: median, hz: median > 0 ? Math.round(1000 / median) : 0 };
  };

  function windowStats(startTs, endTs) {
    let blocking = 0, blockingClipped = 0, longest = 0, preTail = 0;
    for (const e of H.longtasks) {
      const s = e.startTime, en = e.startTime + e.duration;
      if (s < startTs && en > startTs) preTail += Math.min(en, endTs) - startTs;
      if (s >= startTs && s < endTs) {
        blocking += Math.max(0, e.duration - 50);
        longest = Math.max(longest, e.duration);
      }
      const clipped = Math.min(en, endTs) - Math.max(s + 50, startTs);
      if (clipped > 0) blockingClipped += clipped;
    }
    let loafBlocking = 0, loafCount = 0;
    for (const e of H.loafs) {
      if (e.startTime >= startTs && e.startTime < endTs) {
        loafBlocking += e.blockingDuration || 0;
        loafCount++;
      }
    }
    return { blocking, blockingClipped, longestTask: longest, preWindowTaskTail: preTail,
             loafBlockingDuration: loafBlocking, loafCount };
  }

  // ---- the action driver ---------------------------------------------------
  // Owns the fixed wall-clock schedule and both latency detectors. Co-primary A (the rAF
  // poll) is quantized to whole frames and its raw difference is not guaranteed positive,
  // so it is reported as a diagnostic; co-primary B (the MutationObserver on the single
  // dedicated sentinel, characterData:true - childList alone would deliver zero records
  // for a nodeValue write) carries the verdict.
  H.run = async (spec) => {
    const app = window.__BENCH_APP__;
    const sentinel = app.sentinelNode ? app.sentinelNode() : null;
    const usePoll = spec.detector === "poll" || H.observerAttached;
    const useMo = spec.detector === "mo" || H.observerAttached;

    // Row-level total as well as per-action: a no-op control performs no action at all, so
    // without a row-level tally the control gate (mutationRecordCount must be 0) would have
    // no value to read and the control row would fail schema validation.
    // NOTE: this file is one big String.raw template - never use a backtick below.
    let moRecordsTotal = 0;
    let moRecords = 0, moLastTs = -1;
    let mo = null;
    if (useMo && sentinel) {
      mo = new MutationObserver((records) => {
        moRecords += records.length;
        moRecordsTotal += records.length;
        moLastTs = now();
      });
      mo.observe(sentinel, { characterData: true });
    }

    let framesSeen = 0, polling = false, pollBefore = null, pollResolve = null;
    let rafHandle = 0;
    const loop = (ts) => {
      H.lastFrameTs = ts;
      if (polling) {
        framesSeen++;
        if (sentinel && sentinel.nodeValue !== pollBefore && pollResolve) {
          const r = pollResolve; pollResolve = null; polling = false;
          r({ frames: framesSeen, frameTs: ts });
        }
      }
      rafHandle = requestAnimationFrame(loop);
    };
    if (usePoll) rafHandle = requestAnimationFrame(loop);

    app.counters.reset();
    if (H.countDom) H.resetDom();
    H.longtasks.length = 0;
    H.loafs.length = 0;

    const windowStart = now();
    const windowEnd = windowStart + spec.windowMs;
    const actions = [];
    let firstMark = -1, lastCompletion = -1;

    for (let i = 0; i < spec.actions.length; i++) {
      const a = spec.actions[i];
      const target = spec.pacing === "fixed"
        ? windowStart + (i + 1) * spec.intervalMs
        : now() + spec.idleMs;
      const wait = target - now();
      if (wait > 0) await delay(wait);

      const before = app.counters.read();
      const phaseOffsetMs = usePoll && H.lastFrameTs > 0 ? now() - H.lastFrameTs : null;
      if (sentinel) pollBefore = sentinel.nodeValue;
      framesSeen = 0;
      moRecords = 0; moLastTs = -1;

      const pollPromise = usePoll && sentinel
        ? new Promise((r) => { polling = true; pollResolve = r; })
        : null;

      const mark = now();
      if (firstMark < 0) firstMark = mark;
      if (spec.discardResult) app.s1.toggleDiscard(a.index, a.to);
      else app.s1.toggle(a.index, a.to);

      let pollResult = null;
      if (pollPromise) {
        pollResult = await Promise.race([
          pollPromise,
          delay(spec.pollTimeoutMs).then(() => null),
        ]);
        if (pollResult === null) { polling = false; pollResolve = null; }
      }
      await delay(spec.quiescenceMs);
      const completion = now();
      lastCompletion = completion;
      const after = app.counters.read();
      const delta = {};
      for (const k of Object.keys(after)) delta[k] = after[k] - (before[k] || 0);

      actions.push({
        index: a.index,
        to: a.to,
        targetMs: target - windowStart,
        actualMs: mark - windowStart,
        scheduleOverrunMs: mark - target,
        framesToUpdate: pollResult ? pollResult.frames : (usePoll ? null : undefined),
        actionToNextFrameMs: pollResult ? pollResult.frameTs - mark : (usePoll ? null : undefined),
        phaseOffsetMs: phaseOffsetMs,
        actionToWriteTaskEndMs: useMo ? (moLastTs >= 0 ? moLastTs - mark : null) : undefined,
        mutationRecordCount: useMo ? moRecords : undefined,
        counterDelta: delta,
        completedInWindow: completion <= windowEnd,
      });
    }

    const remaining = windowEnd - now();
    if (remaining > 0) await delay(remaining);
    const tailStart = now();
    await delay(spec.quiescenceMs);
    const tailWork = H.longtasks
      .filter((e) => e.startTime >= tailStart)
      .reduce((s, e) => s + e.duration, 0);

    if (mo) mo.disconnect();
    if (usePoll) cancelAnimationFrame(rafHandle);

    const stats = windowStats(windowStart, windowEnd);
    const completed = actions.filter((a) => a.completedInWindow).length;
    return Object.assign(stats, {
      windowMs: spec.windowMs,
      actions: actions,
      actionsCompletedInWindow: completed,
      windowOverflow: completed < spec.actions.length,
      actionSequenceMs: spec.pacing === "selfPaced" && firstMark >= 0
        ? lastCompletion - firstMark
        : null,
      mutationRecordCount: useMo ? moRecordsTotal : undefined,
      tailWorkAfterWindowMs: tailWork,
      counters: app.counters.read(),
      domOps: H.countDom ? H.readDom() : null,
      violations: H.violations.slice(),
      observersConstructed: H.observersConstructed,
      rawEntries: { longtask: H.longtasks.slice(), loaf: H.loafs.slice() },
      supportedEntryTypes: H.supported,
    });
  };
})();
`;
