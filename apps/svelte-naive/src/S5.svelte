<script lang="ts">
  import * as core from "@bench/core";
  import { s5 } from "./scenarios.svelte.js";
  const { count }: { count: number } = $props();
  s5.init(count);
  const indices = Array.from({ length: count }, (_u, i) => i);
</script>

<div id="s5-root">
  {#each indices as i (i)}
    <span class="v">{(core.count("consumerUpdates"), s5.list[i] ?? 0)}</span>
  {/each}
</div>
