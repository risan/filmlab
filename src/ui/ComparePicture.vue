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
const emit = defineEmits<{ choose: [] }>();
const canvas = useTemplateRef<HTMLCanvasElement>("canvas");
const state = ref<"waiting" | "drawn" | "failed">("waiting");
const problem = ref("");
/** Also while a picture in the old size is still there. */
const isBusy = ref(true);
let turn = 0;

async function draw(isNewFilm: boolean): Promise<void> {
  const mine = ++turn;
  const isWanted = () => mine === turn;
  isBusy.value = true;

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
      isBusy.value = false;
    }
  } catch (error) {
    if (isWanted()) {
      console.error(error);
      clearSmall(canvas.value!);
      state.value = "failed";
      isBusy.value = false;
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
  <div class="place">
    <div
      class="picture"
      :style="{ width: `${width}px`, height: `${height}px` }"
      @click="emit('choose')"
    >
      <canvas
        ref="canvas"
        width="3"
        height="2"
        role="img"
        :aria-label="`Your photo on ${filmCard(film).fullName}`"
        :aria-busy="isBusy"
      ></canvas>
    </div>
    <!-- Not in the picture, because that can be a narrow line. -->
    <p v-if="state === 'waiting'">Developing…</p>
    <p v-else-if="state === 'failed'" role="alert">{{ problem }}</p>
  </div>
</template>

<style scoped>
.place {
  display: grid;
  place-items: center;
}

.picture,
p {
  grid-area: 1 / 1;
}

.picture {
  position: relative;
  background: var(--canvas);
  cursor: pointer;
}

canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}

p {
  position: relative;
  padding: 0 var(--space-3);
  color: var(--muted);
  text-align: center;
}
</style>
