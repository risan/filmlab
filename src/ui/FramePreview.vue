<script setup lang="ts">
import { onBeforeUnmount, toRaw, useTemplateRef, watch } from "vue";
import { loadFrameFont } from "../frame";
import type { Frame } from "../io/export";
import { settingsOf, type PhotoItem } from "../store";
import { drawSmall, restored } from "./engine-host";

const { photo, frame } = defineProps<{ photo: PhotoItem; frame: Frame }>();
const canvas = useTemplateRef<HTMLCanvasElement>("canvas");
const developed = document.createElement("canvas");
/** Long side of the photo. Larger than its small picture, so that letters and digits are sharp. */
const SIZE = 800;
let turn = 0;

watch(
  [() => photo.id, () => photo.thumbnail, () => frame, restored],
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
      return;
    }

    const scale = SIZE / Math.max(developed.width, developed.height);
    const width = Math.round(developed.width * scale);
    const height = Math.round(developed.height * scale);
    const { x, y } = frame.margins(width, height);
    const target = canvas.value!;
    target.width = width + 2 * x;
    target.height = height + 2 * y;
    const context = target.getContext("2d")!;
    context.imageSmoothingQuality = "high";
    context.drawImage(developed, x, y, width, height);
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
