<script lang="ts">
  import { s4 } from "./scenarios.svelte.js";
  import type { S4Mode } from "@bench/core";
  const { mode }: { mode: S4Mode } = $props();
  s4.mode = mode;
</script>

<div id="s4-root">
  {#if s4.shown}
    {#each s4.indices as i (i)}
      {#if mode === "spread"}
        <div class="n" {...s4.bag(i)}></div>
      {:else if mode === "dynamic"}
        <div
          class="n"
          data-a={s4.bag(i)["data-a"]}
          data-b={s4.bag(i)["data-b"]}
          data-c={s4.bag(i)["data-c"]}
          data-d={s4.bag(i)["data-d"]}
        ></div>
      {:else}
        <div class="n" data-a="a" data-b="b" data-c="c" data-d="d"></div>
      {/if}
    {/each}
  {/if}
</div>
