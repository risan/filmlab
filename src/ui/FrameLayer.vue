<script setup lang="ts">
import { onMounted, useTemplateRef, watch } from "vue";
import { loadFrameFont } from "../frame";
import type { Frame } from "../io/export";

/** All in pixels of the canvas. The picture can be larger than the canvas and start outside of it. */
const props = defineProps<{
  frame: Frame;
  canvasWidth: number;
  canvasHeight: number;
  x: number;
  y: number;
  width: number;
  height: number;
}>();
const canvas = useTemplateRef<HTMLCanvasElement>("canvas");

function draw(): void {
  if (!canvas.value) {
    return;
  }

  const { frame, x, y, width, height } = props;
  const margins = frame.margins(width, height);
  canvas.value.width = props.canvasWidth;
  canvas.value.height = props.canvasHeight;
  const context = canvas.value.getContext("2d")!;
  context.translate(x - margins.x, y - margins.y);
  // The holes at the ends of the strip go on after it, which a file cuts off.
  context.beginPath();
  context.rect(0, 0, width + 2 * margins.x, height + 2 * margins.y);
  context.clip();
  frame.draw(context, width, height);
}

watch(props, draw, { flush: "post" });
onMounted(async () => {
  await loadFrameFont();
  draw();
});
</script>

<template>
  <canvas ref="canvas" aria-hidden="true"></canvas>
</template>

<style scoped>
canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
}
</style>
