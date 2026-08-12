<script lang="ts">
  import { s3 } from "./scenarios.svelte.js";
  const { rows }: { rows: number } = $props();
  s3.init(rows);
  const view = $derived(s3.view);
</script>

<div id="s3-root">
  <input id="s3-input" oninput={(e) => s3.input((e.target as HTMLInputElement).value)} />
  <div id="s3-list" style="height: {view.height}px">
    {#each view.rows as item (item.id)}
      <div class="row">{item.name}</div>
    {/each}
  </div>
</div>
