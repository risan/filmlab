<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from "vue";
import { filmCard } from "../films";
import { settings } from "../store";
import { clearSmall, drawLarge, photoSize, restored } from "./engine-host";
import { advice } from "./problems";

const { film, width, height } = defineProps<{
  film: string;
  /** Size on screen. */
  width: number;
  height: number;
}>();
const canvas = useTemplateRef<HTMLCanvasElement>("canvas");
const state = ref<"waiting" | "drawn" | "failed">("waiting");
const problem = ref("");
let turn = 0;

async function draw(isNewFilm: boolean): Promise<void> {
  const mine = ++turn;
  const isWanted = () => mine === turn;

  if (isNewFilm) {
    // The picture of one film must never stand above the name of another one.
    clearSmall(canvas.value!);
    state.value = "waiting";
  } else {
    // The size of a window changes many times on its way.
    await new Promise((resolve) => setTimeout(resolve, 150));
  }

  if (!isWanted() || width < 1 || height < 1) {
    return;
  }

  try {
    if (await drawLarge(canvas.value!, { ...settings.value, film }, { width, height }, isWanted)) {
      state.value = "drawn";
    }
  } catch (error) {
    if (isWanted()) {
      console.error(error);
      clearSmall(canvas.value!);
      state.value = "failed";
      problem.value = advice(
        error,
        "This film could not be drawn. Close this window and try again.",
      );
    }
  }
}

onMounted(() => draw(true));

watch(
  [() => film, () => width, () => height, photoSize, restored],
  ([name], [before]) => draw(name !== before),
  { flush: "post" },
);

onBeforeUnmount(() => {
  turn++;
});
</script>

<template>
  <div class="picture" :style="{ width: `${width}px`, height: `${height}px` }">
    <canvas
      ref="canvas"
      width="3"
      height="2"
      role="img"
      :aria-label="`Your photo on ${filmCard(film).fullName}`"
      :aria-busy="state === 'waiting'"
    ></canvas>
    <p v-if="state === 'waiting'">Developing…</p>
    <p v-else-if="state === 'failed'" role="alert">{{ problem }}</p>
  </div>
</template>

<style scoped>
.picture {
  position: relative;
  display: grid;
  overflow: hidden;
  place-items: center;
  background: var(--canvas);
}

canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}

p {
  position: relative;
  padding: var(--space-3);
  color: var(--muted);
  text-align: center;
}
</style>
