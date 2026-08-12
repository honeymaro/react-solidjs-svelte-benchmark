<script lang="ts">
  import * as core from "@bench/core";
  import type { Item, ReadMode } from "@bench/core";

  // One consumer of the derived list. The duplicated-derivation variant: each consumer has
  // its own $derived recomputing the shared filter, so a single item toggle runs the
  // derivation once per consumer.
  //
  // No {#if} here on purpose: a block would add marker comments and change the DOM shape
  // against the other apps. The sentinel is selected with a conditional attribute instead,
  // which Svelte omits when the value is undefined, so the shape hash matches.
  interface Props {
    index: number;
    read: ReadMode;
    items: readonly Item[];
  }
  const { index, read, items }: Props = $props();

  const value = $derived.by(() => {
    core.count("consumerUpdates");
    return core.project(core.filterReady(items), read);
  });
</script>

<span class="c" id={index === 0 ? "bench-sentinel" : undefined}>{value}</span>
