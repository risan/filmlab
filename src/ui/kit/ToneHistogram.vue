<script setup lang="ts">
import { computed } from "vue";
import { histogram } from "../engine-host";

const COUNTS = 64;
const HEIGHT = 32;

const areas = computed(() => {
  const counts = histogram.value;

  if (!counts) {
    return [];
  }

  // Pure black and white can hold most of a picture. They may be cut off, so the rest stays readable.
  const middle = counts.filter((_, i) => i % COUNTS > 0 && i % COUNTS < COUNTS - 1);
  const top = Math.max(1, ...middle);

  return ["var(--layer-red)", "var(--layer-green)", "var(--layer-blue)"].map((color, k) => {
    const line = Array.from({ length: COUNTS }, (_, i) => {
      const height = Math.min(1, counts[k * COUNTS + i]! / top) * HEIGHT;

      return `L${i} ${(HEIGHT - height).toFixed(2)}`;
    });

    return { color, path: `M0 ${HEIGHT}${line.join("")}L${COUNTS - 1} ${HEIGHT}Z` };
  });
});
</script>

<template>
  <svg
    class="histogram"
    :viewBox="`0 0 ${COUNTS - 1} ${HEIGHT}`"
    preserveAspectRatio="none"
    role="img"
    aria-label="Histogram: dark tones on the left, bright tones on the right"
  >
    <path v-for="area in areas" :key="area.color" :d="area.path" :style="{ fill: area.color }" />
  </svg>
</template>

<style scoped>
.histogram {
  display: block;
  width: 100%;
  isolation: isolate;
}

path {
  mix-blend-mode: multiply;
  opacity: 0.75;
}

@media (prefers-color-scheme: dark) {
  path {
    mix-blend-mode: screen;
  }
}
</style>
