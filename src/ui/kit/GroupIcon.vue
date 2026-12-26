<script setup lang="ts">
import type { FilmGroup } from "../../films";

defineProps<{ group: FilmGroup }>();
</script>

<!-- What each kind of film looks like: a negative is orange, a slide sits in a frame, and an instant print has a wide edge. -->
<template>
  <svg class="kind" viewBox="0 0 16 16" aria-hidden="true">
    <template v-if="group === 'Popular'">
      <path
        fill="#ff6b2c"
        d="M8.3.8c.4 2.8 4.9 4.6 4.9 8.9A5.1 5.1 0 0 1 8 15.2a5.1 5.1 0 0 1-5.2-5.4c0-2 .9-3.3 2-4.4.3 1.1.8 1.7 1.4 2C6.1 5 6.8 2.4 8.3.8Z"
      />
      <path
        fill="#ffd08a"
        d="M8.2 7.9c.2 1.5 2.3 2.2 2.3 4.3a2.4 2.4 0 0 1-4.8 0c0-1.9 2-2.4 2.5-4.3Z"
      />
    </template>
    <path
      v-else-if="group === 'Favourites'"
      fill="#e5574c"
      d="M8 14.2 2 8.3a3.7 3.7 0 0 1 5.2-5.2l.8.8.8-.8A3.7 3.7 0 0 1 14 8.3Z"
    />
    <template v-else-if="group === 'Colour negative'">
      <rect x="1" y="2" width="14" height="12" rx="1.5" fill="#d9702e" />
      <path
        fill="#6e2f0c"
        d="M2.5 3.2H4v1.4H2.5ZM5.7 3.2h1.5v1.4H5.7ZM8.9 3.2h1.5v1.4H8.9ZM12 3.2h1.5v1.4H12ZM2.5 11.4H4v1.4H2.5ZM5.7 11.4h1.5v1.4H5.7ZM8.9 11.4h1.5v1.4H8.9ZM12 11.4h1.5v1.4H12Z"
      />
      <rect x="2.5" y="5.6" width="11" height="4.8" fill="#ffd9a8" />
      <path fill="#2b7f8c" d="M2.5 10.4V9l3-2.2 2.4 1.9 2-1.3 3.6 2.4v.6Z" />
    </template>
    <template v-else-if="group === 'Slide'">
      <rect
        x="1.4"
        y="1.4"
        width="13.2"
        height="13.2"
        rx="2"
        fill="#f2efe8"
        stroke="#a39e92"
        stroke-width=".8"
      />
      <rect x="3.6" y="4.8" width="8.8" height="6.4" rx=".5" fill="#4a9be0" />
      <path
        fill="#2b8f58"
        d="M3.6 10.7V9.6l2.7-2.3 2.1 1.9 1.6-1.2 2.4 1.8v.9a.5.5 0 0 1-.5.5H4.1a.5.5 0 0 1-.5-.5Z"
      />
    </template>
    <template v-else-if="group === 'Instant'">
      <rect
        x="2.6"
        y=".9"
        width="10.8"
        height="14.2"
        rx="1.2"
        fill="#ffffff"
        stroke="#a39e92"
        stroke-width=".8"
      />
      <rect x="4.2" y="2.9" width="7.6" height="8" fill="#6cb8dd" />
      <path fill="#e8a24a" d="M4.2 10.9V9.2l2.2-2 2 1.7 1.3-1 2.1 1.6v1.4Z" />
    </template>
    <template v-else-if="group === 'Black and white'">
      <circle cx="8" cy="8" r="6.3" fill="#1a1a1a" stroke="#8c8c8c" />
      <path fill="#f5f5f5" d="M8 2.2a5.8 5.8 0 0 0 0 11.6Z" />
    </template>
    <template v-else-if="group === 'Digital'">
      <path
        fill="#4a4f59"
        d="M5.4 3.6 6.4 2h3.2l1 1.6h3a1.4 1.4 0 0 1 1.4 1.4v7.4a1.4 1.4 0 0 1-1.4 1.4H2.4A1.4 1.4 0 0 1 1 12.4V5a1.4 1.4 0 0 1 1.4-1.4Z"
      />
      <circle cx="8" cy="8.6" r="3.6" fill="#d8dde6" />
      <circle cx="8" cy="8.6" r="2.2" fill="#2f6fd0" />
    </template>
    <template v-else>
      <path fill="#7d8aa0" d="M1.5 7h13v5.8a1.4 1.4 0 0 1-1.4 1.4H2.9a1.4 1.4 0 0 1-1.4-1.4Z" />
      <path
        fill="#f2f2f2"
        stroke="#7d8aa0"
        stroke-width=".6"
        d="M1.3 4.6 13.6 1.5l.7 2.6L1.9 7.1Z"
      />
      <path fill="#1a1a1a" d="m3.6 4 2.1-.5 1.1 2.4-2.1.5ZM7.8 3l2.1-.6 1.1 2.4-2.1.5Z" />
    </template>
  </svg>
</template>

<style scoped>
.kind {
  display: block;
  flex: none;
  width: var(--space-4);
  height: var(--space-4);
}
</style>
