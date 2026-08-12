<script lang="ts">
  import * as core from "@bench/core";

  // Reads the ONE shared derived projection. No local $derived here: that is the naive
  // variant. No {#if} either, so the DOM shape matches the other apps; the sentinel is
  // selected with a conditional attribute, which Svelte omits when undefined.
  interface Props {
    index: number;
    value: string;
  }
  const { index, value }: Props = $props();

  $effect.pre(() => {
    void value;
    core.count("consumerUpdates");
  });
</script>

<span class="c" id={index === 0 ? "bench-sentinel" : undefined}>{value}</span>
