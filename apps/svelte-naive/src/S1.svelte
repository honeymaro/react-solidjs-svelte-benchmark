<script lang="ts">
  import * as core from "@bench/core";
  import type { S1Config } from "@bench/core";
  import Consumer from "./Consumer.svelte";
  import { s1 } from "./s1.svelte.js";

  const { cfg }: { cfg: S1Config } = $props();
  s1.init(cfg);

  const indices = Array.from({ length: cfg.consumers }, (_unused, i) => i);
</script>

<div id="s1-root">
  {#each indices as i (i)}
    <Consumer index={i} read={cfg.read} items={s1.items} />
  {/each}
</div>
