<script setup lang="ts">
import type { SocialApp } from "../crop-tool";

defineProps<{ app: SocialApp }>();

/** Small signs of our own that say which app a shape is for, drawn like the badges of the film makers. */
const TILES: Record<SocialApp, string> = {
  instagram: "linear-gradient(35deg, #ffc64d, #f4513b 38%, #c62f92 68%, #6a4bd8)",
  tiktok: "#000000",
  pinterest: "#e60023",
  youtube: "#ff0033",
  facebook: "#1877f2",
  x: "#000000",
};
const NOTE = "M8.6 3.6v6.3a2 2 0 1 1-2-2M8.6 3.8c.2 1.5 1.3 2.4 2.8 2.5";
</script>

<template>
  <svg class="app" viewBox="0 0 16 16" aria-hidden="true" :style="{ background: TILES[app] }">
    <template v-if="app === 'instagram'">
      <rect x="3.4" y="3.4" width="9.2" height="9.2" rx="2.8" />
      <circle cx="8" cy="8" r="2.1" />
      <path d="M10.7 5.3v.01" />
    </template>
    <template v-else-if="app === 'tiktok'">
      <path :d="NOTE" stroke="#25f4ee" transform="translate(-.6 -.3)" />
      <path :d="NOTE" stroke="#fe2c55" transform="translate(.6 .4)" />
      <path :d="NOTE" />
    </template>
    <path
      v-else-if="app === 'pinterest'"
      d="M6.5 13 8.2 6.4M5.5 8.4a3 3 0 1 1 3.2 1.9c-.8 0-1.3-.3-1.5-.8"
    />
    <path v-else-if="app === 'youtube'" fill="#ffffff" d="M6.6 5.4v5.2L10.9 8Z" />
    <path v-else-if="app === 'facebook'" d="M10.6 4h-.7A1.9 1.9 0 0 0 8 5.9V13M5.9 8.3h4.2" />
    <path v-else d="m4.8 4.5 6.4 7M11.2 4.5l-6.4 7" />
  </svg>
</template>

<style scoped>
.app {
  display: block;
  flex: none;
  width: var(--space-4);
  height: var(--space-4);
  border-radius: var(--radius-small);
  /* Black tiles have an edge on dark panels. */
  box-shadow: 0 0 0 1px var(--line);
  fill: none;
  stroke: var(--on-photo);
  stroke-linecap: round;
  stroke-linejoin: round;
  stroke-width: 1.5;
}
</style>
