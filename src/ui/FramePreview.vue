<script setup lang="ts">
import { onBeforeUnmount, toRaw, useTemplateRef, watch } from "vue";
import { framing, WHOLE } from "../engine/crop";
import { loadFrameFont } from "../frame";
import type { Frame } from "../io/export";
import { settingsOf, type PhotoItem } from "../store";
import { clearSmall, drawSmall, photoSize, restored } from "./engine-host";

const { photo, frame } = defineProps<{
  /** The open photo. */
  photo: PhotoItem;
  frame: Frame;
}>();
const canvas = useTemplateRef<HTMLCanvasElement>("canvas");
const developed = document.createElement("canvas");
/** Long side of the photo. Larger than its small picture, so that letters and digits are sharp. */
const SIZE = 800;
let turn = 0;

watch(
  [() => photo.id, () => photo.thumbnail, () => frame, photoSize, restored],
  async () => {
    const mine = ++turn;
    const isWanted = () => mine === turn;
    await loadFrameFont();

    if (
      !photo.thumbnail ||
      !(await drawSmall(
        developed,
        photo.thumbnail,
        { ...settingsOf(photo) },
        photo.seed,
        isWanted,
        toRaw(photo.crop),
      )) ||
      !isWanted()
    ) {
      if (isWanted() && canvas.value) {
        // Better nothing than a border or a date that will not be there.
        clearSmall(canvas.value);
      }

      return;
    }

    // A small part of the small picture has only a few pixels, too few to know its shape.
    const shape = photoSize.value ? framing(photo.crop ?? WHOLE, photoSize.value) : developed;
    const scale = SIZE / Math.max(shape.width, shape.height);
    const width = Math.round(shape.width * scale);
    const height = Math.round(shape.height * scale);
    const { x, top, bottom } = frame.margins(width, height);
    const target = canvas.value!;
    target.width = width + 2 * x;
    target.height = height + top + bottom;
    const context = target.getContext("2d")!;
    context.imageSmoothingQuality = "high";
    context.drawImage(developed, x, top, width, height);
    frame.draw(context, width, height);
  },
  { immediate: true, flush: "post" },
);

onBeforeUnmount(() => {
  turn++;
});
</script>

<template>
  <div class="preview">
    <canvas ref="canvas" width="3" height="2" role="img" aria-label="How it will look"></canvas>
  </div>
</template>

<style scoped>
/* Always the same height, so nothing jumps when another border is chosen. */
.preview {
  display: grid;
  height: 200px;
  padding: var(--space-3);
  place-items: center;
  border-radius: var(--radius);
  background: var(--canvas);
}

canvas {
  max-width: 100%;
  min-height: 0;
  max-height: 176px;
}
</style>
