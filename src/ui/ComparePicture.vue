<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, shallowRef, useTemplateRef, watch } from "vue";
import type { Place } from "../engine/engine";
import { filmCard } from "../films";
import { settings } from "../store";
import { clearSmall, drawLarge, photoSize, restored, sharper } from "./engine-host";
import { advice } from "./problems";
import { FIT, transformTo, zoomedAt } from "./zoom-place";

const { film, width, height, most } = defineProps<{
  film: string;
  /** Size on screen. */
  width: number;
  height: number;
  /** Largest zoom. */
  most: number;
}>();
/** All pictures show the same one. */
const place = defineModel<Place>("place", { required: true });
const emit = defineEmits<{ choose: [] }>();
const canvas = useTemplateRef<HTMLCanvasElement>("canvas");
/** Lies on top of the whole picture, which stays visible around it until the next drawing is there. */
const closeUp = useTemplateRef<HTMLCanvasElement>("closeUp");
const drawnPlace = shallowRef<Place>();
const isEnlarging = ref(false);
/** Goes up with everything that needs a new close-up. */
let wish = 0;
/** A finger or mouse that moves further than this, in pixels, does not choose the film. */
const STILL = 6;
type Point = { x: number; y: number };
const pointers = new Map<number, Point>();
let pressed: Point = { x: 0, y: 0 };
/** Where two fingers began, and what the picture showed then. */
let pinch: { place: Place; one: Point; two: Point } | undefined;
const gap = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const middle = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
/** Somebody who looks at details must not leave the window by accident. */
let canChoose = false;
/** Nothing may be drawn any more. A drawing that is on its way ends later than this picture. */
let isGone = false;
const state = ref<"waiting" | "drawn" | "failed">("waiting");
const problem = ref("");
/** Also while a picture in the old size is still there. */
const isBusy = ref(true);
let turn = 0;

async function draw(isNewFilm: boolean): Promise<void> {
  const mine = ++turn;
  const isWanted = () => mine === turn;
  isBusy.value = true;
  drawnPlace.value = undefined;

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
      void enlarge();
    }
  } catch (error) {
    if (isWanted()) {
      fail(error);
    }
  }
}

function fail(error: unknown): void {
  console.error(error);
  clearSmall(canvas.value!);
  drawnPlace.value = undefined;
  state.value = "failed";
  isBusy.value = false;
  problem.value = advice(error, "This film could not be drawn. Close this window and try again.");
}

/** Draws the close-up until it shows what was wanted last. Fingers are faster than the graphics card. */
async function enlarge(): Promise<void> {
  wish++;

  if (isEnlarging.value) {
    return;
  }

  isEnlarging.value = true;
  let done = 0;

  while (!isGone && done !== wish && state.value === "drawn" && place.value.zoom > 1) {
    done = wish;
    const mine = turn;
    const isWanted = () => mine === turn;
    const wanted = place.value;
    const look = { ...settings.value, film };

    try {
      if (await drawLarge(closeUp.value!, look, { width, height }, isWanted, wanted)) {
        drawnPlace.value = wanted;
      }
    } catch (error) {
      // The whole picture is still there, and the next movement tries again.
      if (isWanted() && done === wish) {
        console.error(error);
      }
    }
  }

  isEnlarging.value = false;
}

function press(event: PointerEvent): void {
  canChoose = pointers.size === 0 && place.value.zoom === 1;
  pressed = { x: event.clientX, y: event.clientY };
  pointers.set(event.pointerId, pressed);
  (event.currentTarget as Element).setPointerCapture(event.pointerId);
  startPinch();
}

function release(event: PointerEvent): void {
  pointers.delete(event.pointerId);
  startPinch();
}

function startPinch(): void {
  const [one, two] = [...pointers.values()];
  pinch = one && two && { place: place.value, one, two };
}

function drag(event: PointerEvent): void {
  const last = pointers.get(event.pointerId);

  if (!last) {
    return;
  }

  const now = { x: event.clientX, y: event.clientY };
  pointers.set(event.pointerId, now);

  if (Math.hypot(now.x - pressed.x, now.y - pressed.y) > STILL) {
    canChoose = false;
  }

  if (pinch) {
    // Always from the start: each finger has events of its own, and between them the gap can shrink for a moment.
    const [one, two] = [...pointers.values()] as [Point, Point];
    zoomBy(
      gap(one, two) / Math.max(1, gap(pinch.one, pinch.two)),
      middle(pinch.one, pinch.two),
      middle(one, two),
      pinch.place,
    );
  } else {
    zoomBy(1, last, now);
  }
}

/** Both points are on the page. */
function zoomBy(factor: number, from: Point, to = from, start = place.value): void {
  const { left, top } = canvas.value!.parentElement!.getBoundingClientRect();
  const share = ({ x, y }: Point) => ({ x: (x - left) / width, y: (y - top) / height });
  const zoom = Math.min(most, start.zoom * factor);
  place.value = zoomedAt(start, zoom, share(from), share(to));
}

/** Browsers give pixels, as long as nobody asks for the unit. */
function wheel({ deltaY, clientX, clientY }: WheelEvent): void {
  zoomBy(Math.exp(-deltaY * 0.002), { x: clientX, y: clientY });
}

function choose(): void {
  if (canChoose) {
    emit("choose");
  }
}

onMounted(() => draw(true));

watch(
  [() => film, () => width, () => height, photoSize, restored],
  ([name], [before]) => draw(name !== before),
  { flush: "post" },
);

watch([place, sharper], enlarge, { flush: "post" });
watch(place, () => {
  canChoose = false;
});

onBeforeUnmount(() => {
  isGone = true;
  turn++;
});
</script>

<template>
  <div class="place">
    <div
      class="picture"
      :class="{ zoomed: place.zoom > 1 }"
      :style="{ width: `${width}px`, height: `${height}px` }"
      @click="choose"
      @pointerdown="press"
      @pointermove="drag"
      @pointerup="release"
      @pointercancel="release"
      @wheel.prevent="wheel"
    >
      <canvas
        ref="canvas"
        width="3"
        height="2"
        role="img"
        :aria-label="`Your photo on ${filmCard(film).fullName}`"
        :aria-busy="isBusy || isEnlarging"
        :style="{ transform: transformTo(FIT, place) }"
      ></canvas>
      <canvas
        v-show="drawnPlace && place.zoom > 1"
        ref="closeUp"
        width="3"
        height="2"
        aria-hidden="true"
        :style="{ transform: transformTo(drawnPlace ?? FIT, place) }"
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
  overflow: hidden;
  background: var(--canvas);
  cursor: pointer;
  touch-action: none;
  user-select: none;
  -webkit-touch-callout: none;
}

.zoomed {
  cursor: grab;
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
