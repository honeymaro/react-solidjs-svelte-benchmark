<script lang="ts">
  import * as core from "@bench/core";
  import { s2 } from "./s2.svelte.js";

  // A component reads the value out of the container and draws it to canvas, which is what makes
  // the read a reactive read rather than a bare property access.
  let host: HTMLDivElement | undefined = $state();

  $effect(() => {
    const value = s2.v;
    if (host === undefined || value === null) return;
    const target = core.s2Unwrap(value, s2.mode);
    if (typeof target === "number") return; // sentinel put: nothing to draw
    core.s2Draw(core.s2MakeCanvas(host), target, core.S2_TRAVERSE_N);
    s2.drawCount++;
  });
</script>

<div id="s2-root" bind:this={host}></div>
