<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  reactive,
  ref,
  shallowRef,
  toRaw,
  useTemplateRef,
  watch,
} from "vue";
import { Engine, type CompareMode, type Layout, type Look } from "../engine/engine";
import { UnsupportedError } from "../engine/gl/context";
import { filmCard } from "../films";
import { shownBorder, shownDate } from "../finish";
import { openAgain } from "../opening";
import { active, dragging, notify, photos, rollOpen, settings } from "../store";
import CropBox from "./CropBox.vue";
import {
  engine,
  engineError,
  histogram,
  photoSize,
  picking,
  restored,
  setEngine,
  sharper,
} from "./engine-host";
import FrameLayer from "./FrameLayer.vue";
import AppIcon from "./kit/AppIcon.vue";
import type { IconName } from "./kit/icons";
import { advice, isOutdated } from "./problems";

/** While `cropping`, the whole photo is shown with the crop on top. */
const { cropping } = defineProps<{ cropping: boolean }>();
defineEmits<{ choose: []; done: [] }>();

const canvas = useTemplateRef<HTMLCanvasElement>("canvas");
const area = useTemplateRef<HTMLDivElement>("area");
const compare = ref<CompareMode>("slider");
const split = ref(0.5);
/** What shows the original right now: a key, a press on the photo or the button. Each one only ends its own look. */
type Holder = "key" | "photo" | "button";
const holders = reactive(new Set<Holder>());
const holding = computed(() => holders.size > 0);
const zoom = ref(0);
const center = reactive({ x: 0.5, y: 0.5 });
const loading = ref(false);
const failed = ref("");
const look = shallowRef<Look>({});
const layout = shallowRef<Layout>();
/** Canvas pixels per CSS pixel. */
const density = ref(1);
/** Fingers and mouse buttons that are down. The comparison handle keeps following the one that took it. */
const pointers = new Map<number, { x: number; y: number; onHandle: boolean }>();
/** Where the photo is being pressed to see the original. */
let pressed: { x: number; y: number } | undefined;
const darkMode = window.matchMedia("(prefers-color-scheme: dark)");
let observer: ResizeObserver | undefined;

const MODES: { id: CompareMode; label: string; icon: IconName }[] = [
  { id: "slider", label: "Slider", icon: "slider" },
  { id: "beside", label: "Side by side", icon: "beside" },
  { id: "off", label: "Result only", icon: "single" },
];
/** A finger or mouse that moves further than this, in pixels, wants to move the photo. */
const STILL = 6;
const MAX_ZOOM = 4;

const frame = computed(() => {
  const l = layout.value;

  return (
    l && {
      left: `${l.left / density.value}px`,
      top: `${l.top / density.value}px`,
      width: `${l.width / density.value}px`,
      height: `${l.height / density.value}px`,
    }
  );
});

/** Names the film that is really in the picture, also while another one is loading. */
const shownFilm = computed(() => filmCard(look.value.film ?? settings.value.film).name);
const filmPending = computed(() => !look.value.error && look.value.film !== settings.value.film);

/** Side by side, each half of the canvas holds one centred picture. */
const besideLeft = computed(() =>
  layout.value ? (canvas.value!.width / 2 - layout.value.width) / 2 / density.value : 0,
);

/** Where the finished picture is on the canvas, also the parts outside of it. */
const place = computed(() => {
  const l = layout.value;
  const size = engine.value?.pictureSize;

  if (!l || !size) {
    return undefined;
  }

  const { width: canvasWidth, height: canvasHeight } = canvas.value!;
  const width = Math.round(size.width * l.scale);
  const height = Math.round(size.height * l.scale);
  const left = compare.value === "beside" ? Math.round(canvasWidth * 0.75 - l.width / 2) : l.left;

  return {
    canvasWidth,
    canvasHeight,
    width,
    height,
    left: left - Math.round(l.centerX * width - l.width / 2),
    top: l.top - Math.round(l.centerY * height - l.height / 2),
  };
});
/** Like the look of the film, the date is not on the side of the original. */
const dateClip = computed(() =>
  compare.value === "slider" && layout.value
    ? `inset(0 0 0 ${(layout.value.left + split.value * layout.value.width) / density.value}px)`
    : undefined,
);

onMounted(() => {
  window.addEventListener("blur", releaseAll);

  try {
    const created = new Engine(canvas.value!);
    created.onLayout = (next) => {
      layout.value = next;
      photoSize.value = created.photoSize;
      loading.value = false;
    };
    created.onLook = (next) => {
      look.value = next;
    };
    created.onRestore = () => {
      restored.value++;
    };
    created.onFullSize = () => {
      sharper.value++;
    };
    created.onError = (error) => {
      console.error(error);
      notify("Something went wrong while drawing. Try again, or reload the page.");
    };
    setEngine(created);
    matchBackground();
    darkMode.addEventListener("change", matchBackground);
  } catch (error) {
    const unsupported = error instanceof UnsupportedError;

    if (unsupported) {
      // Not an error of this site, so not an error report.
      console.info(error);
    } else {
      console.error(error);
    }

    engineError.value = unsupported
      ? "Film Lab needs WebGL2, which this browser does not offer. Update your browser, or turn on hardware acceleration in its settings."
      : "The graphics card could not be started. Reload the page to try again.";

    return;
  }

  observer = new ResizeObserver(() => resize());
  observer.observe(area.value!);
  resize();
  engine.value!.update(toRaw(settings.value), false);
});

onBeforeUnmount(() => {
  window.removeEventListener("blur", releaseAll);
  observer?.disconnect();
  darkMode.removeEventListener("change", matchBackground);
});

/** The canvas is opaque, which is faster, so it paints the page colour around the photo itself. */
function matchBackground(): void {
  const hex = getComputedStyle(document.documentElement)
    .getPropertyValue("--canvas")
    .trim()
    .slice(1);
  const channel = (at: number) => Number.parseInt(hex.slice(at, at + 2), 16) / 255;
  engine.value!.background = [channel(0), channel(2), channel(4)];
  engine.value!.invalidate();
}

function resize(): void {
  const { clientWidth, clientHeight } = area.value!;

  if (clientWidth === 0 || clientHeight === 0) {
    return;
  }

  const size = Engine.canvasSize(clientWidth, clientHeight, window.devicePixelRatio);
  density.value = size.width / clientWidth;
  engine.value?.resize(size.width, size.height);
}

watch([settings, dragging], () => engine.value?.update(toRaw(settings.value), dragging.value), {
  deep: true,
});

const margins = computed(() => (cropping ? undefined : shownBorder.value?.margins));

watch([compare, split, holding, zoom, center, () => cropping, margins], () => {
  if (engine.value) {
    engine.value.stage = {
      compare: cropping ? "off" : compare.value,
      split: split.value,
      original: holding.value,
      zoom: zoom.value,
      centerX: center.x,
      centerY: center.y,
      whole: cropping,
      margins: margins.value,
    };
    engine.value.invalidate();
  }
});

watch(
  () => cropping,
  () => {
    fit();
    letGo();
  },
);

watch(
  () => active.value?.crop,
  (crop) => {
    if (active.value) {
      engine.value?.setCrop(active.value.id, toRaw(crop));

      if (!cropping) {
        // The place that was enlarged may be gone.
        fit();
      }
    }
  },
);

watch(
  [() => active.value?.id, () => active.value?.held, engine],
  async () => {
    const photo = active.value;
    fit();
    failed.value = "";
    layout.value = undefined;
    photoSize.value = undefined;
    histogram.value = undefined;

    if (!engine.value) {
      return;
    }

    if (!photo || photo.held) {
      engine.value.clear();
      loading.value = false;

      return;
    }

    loading.value = true;

    try {
      // Loading ends with the first drawing, which can also have to wait for the film.
      await engine.value.show({
        id: photo.id,
        file: toRaw(photo.file),
        seed: photo.seed,
        crop: toRaw(photo.crop),
      });
    } catch (error) {
      console.error(error);

      if (active.value?.id === photo.id) {
        engine.value.clear();
        loading.value = false;
        failed.value = `${photo.file.name} could not be opened. ${advice(error, "The file may be damaged, or its format is not supported.")}`;
      }
    }
  },
  { immediate: true },
);

function moveSplit(event: PointerEvent): void {
  const box = layout.value;

  if (box) {
    const x = (event.clientX - area.value!.getBoundingClientRect().left) * density.value;
    split.value = Math.min(1, Math.max(0, (x - box.left) / box.width));
  }
}

function fit(): void {
  zoom.value = 0;
  center.x = 0.5;
  center.y = 0.5;
}

function zoomTo(next: number, clientX?: number, clientY?: number): void {
  const box = layout.value;

  if (!box || !engine.value || cropping) {
    return;
  }

  if (next <= fitScale() * 1.02) {
    fit();

    return;
  }

  const target = Math.min(MAX_ZOOM, next);
  const rect = area.value!.getBoundingClientRect();
  // Keeps the point under the pointer in place. Side by side, each half has its own centre.
  const areaWidth = canvas.value!.width / (compare.value === "beside" ? 2 : 1);
  const px =
    clientX === undefined
      ? 0
      : (((clientX - rect.left) * density.value) % areaWidth) - areaWidth / 2;
  const py =
    clientY === undefined ? 0 : (clientY - rect.top) * density.value - canvas.value!.height / 2;
  const { width, height } = pictureSize();
  // Starts from what is on screen. The wanted centre can be outside of what the last drawing allowed.
  move(
    box.centerX + px / (width * box.scale) - px / (width * target),
    box.centerY + py / (height * box.scale) - py / (height * target),
    target,
  );
  zoom.value = target;
}

function retry(): void {
  engine.value!.update(toRaw(settings.value), false);
}

function pictureSize(): { width: number; height: number } {
  return engine.value?.pictureSize ?? { width: 1, height: 1 };
}

function fitScale(): number {
  const { width, height } = pictureSize();
  const { x, y } = margins.value?.(width, height) ?? { x: 0, y: 0 };
  const { width: canvasWidth, height: canvasHeight } = canvas.value!;

  return Math.min(
    (compare.value === "beside" ? canvasWidth / 2 : canvasWidth) / (width + 2 * x),
    canvasHeight / (height + 2 * y),
  );
}

/** Moves the visible part, but never past the edge of the photo. */
function move(x: number, y: number, scale: number): void {
  const { width, height } = pictureSize();
  const areaWidth = compare.value === "beside" ? canvas.value!.width / 2 : canvas.value!.width;
  const halfX = Math.min(0.5, areaWidth / 2 / (width * scale));
  const halfY = Math.min(0.5, canvas.value!.height / 2 / (height * scale));
  center.x = Math.min(1 - halfX, Math.max(halfX, x));
  center.y = Math.min(1 - halfY, Math.max(halfY, y));
}

function wheel(event: WheelEvent): void {
  if (layout.value) {
    zoomTo(layout.value.scale * Math.exp(-event.deltaY * 0.002), event.clientX, event.clientY);
  }
}

/** For keys: where the colour would be picked, from 0 to 1 across the visible picture. */
const sampler = useTemplateRef<HTMLButtonElement>("sampler");
const sample = reactive({ x: 0.5, y: 0.5 });
const SAMPLE_STEP = 0.02;

watch(
  () => picking.value !== undefined,
  async (on) => {
    if (on) {
      await nextTick();
      sampler.value?.focus();
    }
  },
);

function moveSample(x: number, y: number): void {
  sample.x = Math.min(0.99, Math.max(0.01, sample.x + x * SAMPLE_STEP));
  sample.y = Math.min(0.99, Math.max(0.01, sample.y + y * SAMPLE_STEP));
}

function pickSample(): void {
  const { left, top, width, height } = layout.value!;
  pick(left + sample.x * width, top + sample.y * height);
}

/** Gives the colour at a place on the canvas to whoever asked for it. */
function pick(x: number, y: number): void {
  const color = engine.value?.colorAt(x, y);

  if (color) {
    const give = picking.value!;
    picking.value = undefined;
    give(color);
  }
}

function press(event: PointerEvent): void {
  if (picking.value) {
    const { left, top } = area.value!.getBoundingClientRect();
    pick((event.clientX - left) * density.value, (event.clientY - top) * density.value);

    return;
  }

  if (cropping) {
    return;
  }

  const handle = (event.target as Element).closest(".handle");
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY, onHandle: !!handle });
  (handle ?? area.value!).setPointerCapture(event.pointerId);

  if (zoom.value && layout.value) {
    center.x = layout.value.centerX;
    center.y = layout.value.centerY;
  }

  if ((handle || !zoom.value) && compare.value === "slider" && pointers.size === 1) {
    moveSplit(event);
  }

  if (compare.value === "off" && pointers.size === 1 && event.button === 0) {
    pressed = { x: event.clientX, y: event.clientY };
    hold("photo", true);
  } else {
    letGo();
  }
}

function hold(holder: Holder, on: boolean): void {
  if (on) {
    holders.add(holder);
  } else {
    holders.delete(holder);
  }
}

function letGo(): void {
  pressed = undefined;
  hold("photo", false);
}

/** In another window, nobody tells this page that a key or a finger was lifted. */
function releaseAll(): void {
  pressed = undefined;
  holders.clear();
}

function drag(event: PointerEvent): void {
  const last = pointers.get(event.pointerId);

  if (!last || !layout.value) {
    return;
  }

  if (pressed && Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) > STILL) {
    letGo();
  }

  const others = [...pointers].filter(([id]) => id !== event.pointerId).map(([, point]) => point);
  pointers.set(event.pointerId, { ...last, x: event.clientX, y: event.clientY });

  if (others.length > 0) {
    const other = others[0]!;
    const before = Math.hypot(last.x - other.x, last.y - other.y);
    const after = Math.hypot(event.clientX - other.x, event.clientY - other.y);
    zoomTo(
      (layout.value.scale * after) / Math.max(1, before),
      (event.clientX + other.x) / 2,
      (event.clientY + other.y) / 2,
    );
  } else if (zoom.value && !last.onHandle) {
    const { width, height } = pictureSize();
    move(
      center.x - ((event.clientX - last.x) * density.value) / (width * zoom.value),
      center.y - ((event.clientY - last.y) * density.value) / (height * zoom.value),
      zoom.value,
    );
  } else if (compare.value === "slider") {
    moveSplit(event);
  }
}

function release(event: PointerEvent): void {
  pointers.delete(event.pointerId);
  letGo();
}

function nudge(step: number): void {
  split.value = Math.min(1, Math.max(0, split.value + step));
}

function toggleZoom(event?: MouseEvent): void {
  if (zoom.value) {
    fit();
  } else {
    zoomTo(1, event?.clientX, event?.clientY);
  }
}

defineExpose({ hold, toggleZoom });
</script>

<template>
  <div class="viewer">
    <div
      ref="area"
      class="area"
      :class="{ zoomed: zoom > 0, pressable: compare === 'off' && !cropping, picking }"
      @pointerdown="press"
      @pointermove="drag"
      @pointerup="release"
      @pointercancel="release"
      @lostpointercapture="release"
      @wheel.prevent="wheel"
      @dblclick="toggleZoom"
    >
      <canvas
        ref="canvas"
        :aria-label="active ? `${active.file.name} on ${shownFilm}` : 'No photo'"
        role="img"
      ></canvas>
      <template v-if="place && active && !failed && !cropping">
        <FrameLayer v-if="shownBorder" :frame="shownBorder" v-bind="place" />
        <FrameLayer
          v-if="shownDate && !holding"
          :frame="shownDate"
          v-bind="place"
          :style="{ clipPath: dateClip }"
        />
      </template>

      <div v-if="frame && active && !failed" class="frame" :style="frame">
        <CropBox v-if="cropping" :key="active.id" />
        <button
          v-if="picking"
          ref="sampler"
          type="button"
          class="sampler"
          aria-label="Place to pick a colour. The arrow keys move it, Enter picks."
          :style="{ left: `${sample.x * 100}%`, top: `${sample.y * 100}%` }"
          @keydown.left.prevent="moveSample(-1, 0)"
          @keydown.right.prevent="moveSample(1, 0)"
          @keydown.up.prevent="moveSample(0, -1)"
          @keydown.down.prevent="moveSample(0, 1)"
          @click="pickSample"
        ></button>
        <template v-if="compare === 'slider' && !holding && !cropping">
          <div
            class="handle"
            role="slider"
            tabindex="0"
            aria-label="Compare original and film"
            aria-valuemin="0"
            aria-valuemax="100"
            :aria-valuenow="Math.round(split * 100)"
            :style="{ left: `${split * 100}%` }"
            @dblclick.stop="split = 0.5"
            @keydown.left.prevent="nudge(-0.05)"
            @keydown.right.prevent="nudge(0.05)"
          >
            <span class="grip"><AppIcon name="handle" /></span>
          </div>
          <div class="names" :class="{ above: shownDate }">
            <span class="tag" :class="{ gone: split <= 0.2 }">Original</span>
            <span class="tag" :class="{ gone: split >= 0.8 }">{{ shownFilm }}</span>
          </div>
        </template>
        <span v-if="holding" class="tag left" :class="{ above: shownDate }">Original</span>
        <span
          v-else-if="compare === 'off' && !cropping"
          class="tag left tip"
          :class="{ above: shownDate }"
        >
          Press the photo to see the original
        </span>
      </div>
      <template v-if="compare === 'beside' && layout && active && !failed && !holding && !cropping">
        <span class="tag" :style="{ left: `${besideLeft + 10}px` }">Original</span>
        <span class="tag" :style="{ left: `calc(50% + ${besideLeft + 10}px)` }">{{
          shownFilm
        }}</span>
      </template>

      <p v-if="engineError || failed" class="notice" role="alert">{{ engineError || failed }}</p>
      <div v-else-if="active && look.error" class="notice unready" role="alert">
        <p>{{ advice(look.error, "This film could not be loaded.") }}</p>
        <button
          v-if="!isOutdated(look.error)"
          type="button"
          class="button"
          @pointerdown.stop
          @click="retry"
        >
          Try again
        </button>
      </div>
      <div v-else-if="active?.held" class="notice unready" role="alert">
        <p>
          The page stopped while it opened {{ active.file.name }}. This photo may be too large for
          this device.
        </p>
        <button type="button" class="button" @pointerdown.stop @click="openAgain(active)">
          Open it again
        </button>
      </div>
      <p v-else-if="loading" class="loading" role="status">Opening photo…</p>
      <p v-else-if="active && filmPending" class="loading pending" role="status">Loading film…</p>
      <div v-else-if="photos.length === 0" class="notice empty">
        <AppIcon name="addPhotos" />
        <p>Drop photos here, or choose them from your device.</p>
        <button type="button" class="button primary" @pointerdown.stop @click="$emit('choose')">
          Choose photos
        </button>
      </div>
    </div>

    <div v-if="cropping" class="bar done">
      <button type="button" class="button primary" @click="$emit('done')">Done</button>
    </div>
    <div v-else class="bar">
      <div class="segments" role="group" aria-label="Compare">
        <button
          v-for="mode in MODES"
          :key="mode.id"
          type="button"
          :aria-label="mode.label"
          :aria-pressed="compare === mode.id"
          @click="compare = mode.id"
        >
          <AppIcon :name="mode.icon" /><span class="wide-only">{{ mode.label }}</span>
        </button>
      </div>
      <button
        type="button"
        class="button hold"
        aria-label="Hold for original"
        :disabled="!active"
        @pointerdown="hold('button', true)"
        @pointerup="hold('button', false)"
        @pointerleave="hold('button', false)"
        @pointercancel="hold('button', false)"
        @keydown.space.prevent="hold('button', true)"
        @keyup.space.prevent="hold('button', false)"
        @blur="hold('button', false)"
        @contextmenu.prevent
      >
        <AppIcon name="eye" /><span class="wide-only">Hold for original</span>
      </button>
      <div class="segments zoom" role="group" aria-label="Zoom">
        <button type="button" :aria-pressed="zoom === 0" :disabled="!active" @click="fit">
          Fit
        </button>
        <button type="button" :aria-pressed="zoom === 1" :disabled="!active" @click="zoomTo(1)">
          100%
        </button>
      </div>
      <button
        type="button"
        class="icon-button"
        aria-label="Film roll"
        :aria-pressed="rollOpen"
        :disabled="photos.length === 0"
        @click="rollOpen = !rollOpen"
      >
        <AppIcon name="roll" />
      </button>
    </div>
  </div>
</template>

<style scoped>
.viewer {
  container: viewer / inline-size;
  display: flex;
  min-width: 0;
  min-height: 0;
  flex-direction: column;
}

.area {
  position: relative;
  flex: 1;
  min-height: 0;
  margin: var(--space-4) var(--space-4) 0;
  overflow: hidden;
  touch-action: none;
  user-select: none;
  -webkit-touch-callout: none;
}

.area.pressable {
  cursor: pointer;
}

.area.zoomed {
  cursor: grab;
}

.area.picking {
  cursor: crosshair;
}

/* Only for people who use the keyboard. A mouse has its own pointer. */
.sampler {
  position: absolute;
  width: var(--space-6);
  height: var(--space-6);
  border: 2px solid var(--on-photo);
  border-radius: var(--radius-round);
  box-shadow: var(--photo-shadow);
  transform: translate(-50%, -50%);
}

.sampler:not(:focus-visible) {
  opacity: 0;
}

canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}

.frame {
  position: absolute;
  pointer-events: none;
}

.tag {
  position: absolute;
  bottom: var(--space-3);
  padding: var(--space-1) var(--space-2);
  border-radius: var(--radius-small);
  background: var(--photo-shade);
  color: var(--on-photo);
  font: var(--type-caption);
  pointer-events: none;
}

.tag.left {
  left: var(--space-3);
}

/* From edge to edge of the photo. When that is too narrow for both names, the row is wider than the photo. */
.names {
  position: absolute;
  bottom: var(--space-3);
  left: 50%;
  display: flex;
  justify-content: space-between;
  gap: var(--space-2);
  width: max-content;
  min-width: calc(100% - 2 * var(--space-3));
  transform: translateX(-50%);
}

.names .tag {
  position: static;
}

/* The date is in the lower corner. */
.above {
  top: var(--space-3);
  bottom: auto;
}

.gone {
  visibility: hidden;
}

/* Explains itself, then gets out of the way. */
.tip {
  animation: disappear 0.4s 4s forwards;
}

@keyframes disappear {
  to {
    visibility: hidden;
    opacity: 0;
  }
}

.handle {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 44px;
  transform: translateX(-50%);
  cursor: ew-resize;
  pointer-events: auto;
  touch-action: none;
}

.handle::before {
  position: absolute;
  top: 0;
  bottom: 0;
  left: calc(50% - 1px);
  width: 2px;
  background: var(--on-photo);
  box-shadow: var(--photo-shadow);
  content: "";
}

.grip {
  position: absolute;
  inset: 0;
  display: grid;
  width: 36px;
  height: 36px;
  margin: auto;
  place-items: center;
  border-radius: var(--radius-round);
  background: var(--on-photo);
  box-shadow: var(--photo-shadow);
  color: var(--strip);
}

.notice,
.loading {
  position: absolute;
  z-index: 1;
  inset: 0;
  display: grid;
  place-content: center;
  max-width: 420px;
  margin: auto;
  text-align: center;
  pointer-events: none;
}

.empty {
  --icon: 40px;
  justify-items: center;
  gap: var(--space-4);
  color: var(--muted);
}

.empty button {
  pointer-events: auto;
}

/* At the top, away from the slider handle. Most films are there at once, which is not worth a message. */
.pending {
  inset: var(--space-4) 0 auto;
  width: max-content;
  animation: appear 0s 0.4s backwards;
}

@keyframes appear {
  from {
    visibility: hidden;
  }
}

/* The old picture is still there, so the message needs its own background. */
.unready {
  height: max-content;
  padding: var(--space-5);
  border-radius: var(--radius);
  background: var(--panel);
  gap: var(--space-3);
  pointer-events: auto;
}

.loading {
  height: max-content;
  width: max-content;
  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius);
  background: var(--photo-shade);
  color: var(--on-photo);
}

.bar {
  display: flex;
  /* The last resort: two rows, and never a button outside. */
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: var(--space-3);
  padding: var(--space-3) var(--space-4);
}

.hold {
  touch-action: none;
  user-select: none;
  -webkit-touch-callout: none;
}

/* Too narrow for words next to the icons. Larger text needs more room, and icons and gaps do not grow with it. */
@container viewer (width < calc(384px + 21rem)) {
  .bar {
    justify-content: space-between;
    gap: var(--space-2);
  }

  .done {
    justify-content: center;
  }

  .hold {
    padding: 0 var(--space-3);
  }

  .wide-only {
    display: none;
  }
}

/* The smallest phones, and small ones held sideways. */
@container viewer (width < calc(342px + 3.6rem)) {
  .bar {
    gap: var(--space-1);
  }

  .segments button,
  .hold {
    padding: 0 var(--space-2);
  }
}

@media (max-width: 899px), (max-height: 500px) {
  .area {
    margin: var(--space-2) var(--space-2) 0;
  }

  .bar {
    padding: var(--space-2);
  }
}

/* The same with larger text. */
@container viewer (width < calc(248px + 3.6rem)) {
  .bar {
    padding: var(--space-2) var(--space-1);
  }

  .segments button,
  .hold {
    padding: 0 var(--space-1);
  }

  /* So the tile stays wider than its text. */
  .zoom button::before {
    inset: var(--space-1) 0;
  }
}
</style>
