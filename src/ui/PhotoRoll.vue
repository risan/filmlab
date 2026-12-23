<script setup lang="ts">
import { useTemplateRef, watch } from "vue";
import { filmCard } from "../films";
import { activeId, dragging, photos, removePhoto, settingsOf } from "../store";
import { drawSmall } from "./engine-host";

const canvases = useTemplateRef<HTMLCanvasElement[]>("canvases");
let turn = 0;

/** Every frame shows its photo with its current look. Waits until a slider is let go. */
watch(
  [
    () =>
      photos.value.map((photo) => [photo.id, photo.thumbnail, { ...settingsOf(photo) }] as const),
    dragging,
    canvases,
  ],
  async () => {
    const mine = ++turn;

    if (dragging.value) {
      return;
    }

    for (const photo of photos.value) {
      const canvas = canvases.value?.find((item) => item.dataset.photo === photo.id);
      const look = JSON.stringify(settingsOf(photo));

      if (!canvas || !photo.thumbnail || canvas.dataset.look === look) {
        continue;
      }

      await drawSmall(canvas, photo.thumbnail, { ...settingsOf(photo) }, photo.seed);

      if (mine !== turn) {
        return;
      }

      canvas.dataset.look = look;
    }
  },
  { immediate: true, flush: "post" },
);
</script>

<template>
  <nav class="roll" aria-label="Photos">
    <ol>
      <li
        v-for="(photo, index) in photos"
        :key="photo.id"
        :class="{ active: photo.id === activeId }"
      >
        <button
          type="button"
          class="frame"
          :aria-label="`Photo ${index + 1}, ${photo.file.name}`"
          :aria-current="photo.id === activeId ? 'true' : undefined"
          @click="activeId = photo.id"
        >
          <canvas
            ref="canvases"
            :data-photo="photo.id"
            width="3"
            height="2"
            aria-hidden="true"
          ></canvas>
          <span v-if="photo.failed" class="failed">Not readable</span>
        </button>
        <span class="print" aria-hidden="true">
          <b>{{ index + 1 }}</b><span>{{ filmCard(settingsOf(photo).film).name }}</span>
        </span>
        <button
          type="button"
          class="remove"
          :aria-label="`Remove ${photo.file.name}`"
          @click="removePhoto(photo.id)"
        >
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 4 8 8M12 4l-8 8" /></svg>
        </button>
      </li>
    </ol>
  </nav>
</template>

<style scoped>
.roll {
  --hole: 8px;
  overflow-x: auto;
  background: var(--strip);
  scrollbar-color: #555 var(--strip);
  scrollbar-width: thin;
}

ol {
  display: flex;
  width: max-content;
  min-width: 100%;
  margin: 0;
  padding: 16px 12px 0;
  /* The holes along the edge of 35mm film. */
  background:
    radial-gradient(#0000 0 0) no-repeat,
    linear-gradient(90deg, var(--table) var(--hole), #0000 0) 5px 5px / 16px 6px repeat-x;
  list-style: none;
}

li {
  position: relative;
  padding: 0 5px;
}

.frame {
  display: block;
  position: relative;
  height: 66px;
  border-radius: 2px;
}

.frame canvas {
  display: block;
  width: auto;
  height: 100%;
  min-width: 48px;
  border-radius: 2px;
  background: #2b2b2b;
}

.frame:focus-visible {
  outline-color: #fff;
}

.active .frame {
  outline: 2px solid #fff;
  outline-offset: 1px;
}

.failed {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  color: #fff;
  font-size: 11px;
}

.print {
  display: flex;
  gap: 8px;
  max-width: 100%;
  overflow: hidden;
  height: 20px;
  contain: inline-size;
  color: var(--edge-print);
  font-size: 11px;
  font-stretch: 80%;
  font-weight: 600;
  line-height: 20px;
  white-space: nowrap;
}

.remove {
  position: absolute;
  top: 2px;
  right: 7px;
  display: grid;
  width: 24px;
  height: 24px;
  place-items: center;
  border-radius: 50%;
  background: rgb(0 0 0 / 0.7);
  opacity: 0;
}

.remove svg {
  width: 14px;
  stroke: #fff;
  stroke-linecap: round;
  stroke-width: 2;
}

li:hover .remove,
li.active .remove,
.remove:focus-visible {
  opacity: 1;
}

@media (max-width: 899px) {
  .frame {
    height: 48px;
  }
}
</style>
