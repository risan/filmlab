<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, toRaw, useTemplateRef, watch } from "vue";
import { framing, WHOLE } from "../engine/crop";
import { dragging, settingsOf, type PhotoItem } from "../store";
import { clearSmall, drawSmall, restored } from "./engine-host";

const { photo } = defineProps<{ photo: PhotoItem }>();
const canvas = useTemplateRef<HTMLCanvasElement>("canvas");
const visible = ref(false);
const look = computed(() => JSON.stringify([settingsOf(photo), photo.crop]));
const size = computed(() => photo.thumbnail && framing(photo.crop ?? WHOLE, photo.thumbnail));
let turn = 0;
let shown = "";
let shownFilm = "";
let observer: IntersectionObserver | undefined;

/** Shows the photo with its current look. Waits until a slider is let go. */
watch(
  [look, () => photo.thumbnail, visible, dragging, restored],
  async () => {
    const mine = ++turn;
    const target = canvas.value;

    if (!target) {
      return;
    }

    if (!visible.value) {
      // Frames outside the screen give their memory back. A batch can have hundreds of them.
      clearSmall(target);
      shown = "";

      return;
    }

    const wanted = look.value;

    if (dragging.value || !photo.thumbnail || shown === wanted) {
      return;
    }

    const { film } = settingsOf(photo);

    // The name below changes at once, so the picture of another film must not stay above it.
    if (shownFilm !== film) {
      clearSmall(target);
      shown = "";
    }

    shownFilm = film;

    if (
      await drawSmall(
        target,
        photo.thumbnail,
        { ...settingsOf(photo) },
        photo.seed,
        () => mine === turn,
        toRaw(photo.crop),
      )
    ) {
      shown = wanted;
    } else if (mine === turn) {
      clearSmall(target);
      shown = "";
    }
  },
  { flush: "post" },
);

onMounted(() => {
  observer = new IntersectionObserver((entries) => {
    visible.value = entries.at(-1)!.isIntersecting;
  });
  observer.observe(canvas.value!);
});

onBeforeUnmount(() => {
  turn++;
  observer?.disconnect();
});
</script>

<template>
  <canvas
    ref="canvas"
    width="3"
    height="2"
    :class="{ empty: !photo.thumbnail }"
    :style="{
      aspectRatio: size ? `${size.width} / ${size.height}` : '3 / 2',
    }"
    aria-hidden="true"
  ></canvas>
</template>

<style scoped>
canvas {
  display: block;
  width: auto;
  height: 100%;
  /* Room for the name of a film below a narrow picture. */
  min-width: 72px;
  border-radius: var(--space-half);
  object-fit: contain;
}

.empty {
  background: var(--strip-hole);
}
</style>
