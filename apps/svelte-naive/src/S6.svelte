<script lang="ts">
  import * as core from "@bench/core";
  import { s6, VARIANT } from "./scenarios.svelte.js";

  let host: HTMLDivElement | undefined = $state();
  let widget: core.StubWidget | null = null;

  if (VARIANT === "naive") {
    // The effect READS the changing value, so it re-runs and recreates the widget on every
    // change. Svelte runs the returned teardown first, so the previous instance is destroyed -
    // which is what leakedInstances distinguishes from a framework that does not.
    $effect(() => {
      const value = s6.value;
      if (host === undefined) return undefined;
      const w = core.createStubWidget(host);
      core.setWidgetMounted(true);
      w.update(value);
      return () => {
        w.destroy();
      };
    });
  } else {
    $effect(() => {
      if (host === undefined) return undefined;
      widget = core.createStubWidget(host);
      core.setWidgetMounted(true);
      return () => {
        widget?.destroy();
        widget = null;
      };
    });
    $effect(() => {
      const value = s6.value;
      widget?.update(value);
    });
  }
</script>

<div id="s6-root" bind:this={host}></div>
