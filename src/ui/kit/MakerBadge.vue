<script setup lang="ts">
import type { Maker } from "../../films";

defineProps<{ maker: Maker }>();

/**
 * A badge of our own for each maker: its initial on the colour of its film boxes. The real logos are trademarks, and
 * using them would look as if the makers were behind this site.
 */
const BADGES: Record<Maker, { tile: string; letter: string; path: string }> = {
  Kodak: { tile: "#ffc20e", letter: "#c4122f", path: "M5 3.8v8.4M11 3.8 5.4 9M7.5 7.2 11.3 12.2" },
  Fujifilm: { tile: "#00853e", letter: "#ffffff", path: "M5.5 12.2V3.8h5.5M5.5 8h4.5" },
  Ilford: { tile: "#f5f5f5", letter: "#111111", path: "M5.5 3.8h5M8 3.8v8.4M5.5 12.2h5" },
  CineStill: {
    tile: "#c8202f",
    letter: "#ffffff",
    path: "M11.3 5.2a4.2 4.2 0 1 0 0 5.6",
  },
  Foma: {
    tile: "#1d4fa0",
    letter: "#ffffff",
    path: "M3.7 12.2V3.8H7.5M3.7 8h3M11 8.2a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z",
  },
  Lomography: { tile: "#d6336c", letter: "#ffffff", path: "M5.5 3.8v8.4h5.5" },
  Harman: { tile: "#f26a21", letter: "#111111", path: "M5 3.8v8.4M11 3.8v8.4M5 8h6" },
  Agfa: { tile: "#e2001a", letter: "#ffffff", path: "M4.6 12.2 8 3.8l3.4 8.4M5.8 9.4h4.4" },
  ARRI: { tile: "#1a2b4c", letter: "#ffffff", path: "M4.6 12.2 8 3.8l3.4 8.4M5.8 9.4h4.4" },
  Hasselblad: { tile: "#111111", letter: "#ffffff", path: "M5 3.8v8.4M11 3.8v8.4M5 8h6" },
  Konica: { tile: "#0a5cab", letter: "#ffffff", path: "M5 3.8v8.4M11 3.8 5.4 9M7.5 7.2 11.3 12.2" },
};
</script>

<template>
  <svg class="badge" viewBox="0 0 16 16" aria-hidden="true">
    <rect width="16" height="16" rx="4" :fill="BADGES[maker].tile" />
    <path :d="BADGES[maker].path" :stroke="BADGES[maker].letter" />
  </svg>
</template>

<style scoped>
.badge {
  display: block;
  flex: none;
  width: var(--badge, var(--space-4));
  height: var(--badge, var(--space-4));
}

path {
  fill: none;
  stroke-linecap: round;
  stroke-linejoin: round;
  stroke-width: 2;
}
</style>
