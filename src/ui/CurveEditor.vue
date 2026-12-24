<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, useTemplateRef, watch } from "vue";
import {
  curveFunction,
  CURVE_TOP,
  formatCurve,
  MAX_POINTS,
  parseCurve,
  type CurvePoint,
} from "../engine/curves";
import type { CurveKey } from "../engine/settings";
import { change, dragging, endGesture, settings } from "../store";
import AppIcon from "./kit/AppIcon.vue";
import ToneHistogram from "./kit/ToneHistogram.vue";

const CHANNELS: { key: CurveKey; label: string; color: string }[] = [
  { key: "curve", label: "All", color: "var(--ink)" },
  { key: "curveRed", label: "Red", color: "var(--layer-red)" },
  { key: "curveGreen", label: "Green", color: "var(--layer-green)" },
  { key: "curveBlue", label: "Blue", color: "var(--layer-blue)" },
];
/** A press this close to a point, in pixels, takes the point. */
const REACH = 20;
/** Steps between two points. */
const STEPS = 16;

const chart = useTemplateRef<HTMLDivElement>("chart");
const channel = shallowRef(CHANNELS[0]!);
const chosen = ref(0);
const points = computed(() => parseCurve(settings.value[channel.value.key]));
const canRemove = computed(() => chosen.value > 0 && chosen.value < points.value.length - 1);
const path = computed(() => {
  const curve = curveFunction(points.value);
  // Goes through every point, so not even the steepest peak is left out.
  const stops = [0, ...points.value.map((point) => point.x), CURVE_TOP];
  const line = stops.slice(1).flatMap((stop, i) =>
    Array.from({ length: STEPS + 1 }, (_, step) => {
      const x = (stops[i]! + ((stop - stops[i]!) * step) / STEPS) / CURVE_TOP;

      return `${(x * 100).toFixed(2)} ${((1 - curve(x)) * 100).toFixed(2)}`;
    }),
  );

  return `M${line.join("L")}`;
});

// Undo and presets can take points away.
watch(points, ({ length }) => {
  chosen.value = Math.min(chosen.value, length - 1);
});

const clamp = (value: number, low = 0, high = CURVE_TOP) =>
  Math.round(Math.min(high, Math.max(low, value)));

function store(next: CurvePoint[], gesture?: string): void {
  change({ [channel.value.key]: formatCurve(next) }, gesture);
}

/** Moves the chosen point. It can never pass the one before or after it. */
function moveTo(x: number, y: number, gesture?: string): void {
  const list = points.value;
  const i = chosen.value;
  const low = i > 0 ? list[i - 1]!.x + 1 : 0;
  const high = i < list.length - 1 ? list[i + 1]!.x - 1 : CURVE_TOP;
  store(list.with(i, { x: clamp(x, low, high), y: clamp(y) }), gesture);
}

/** Adds a point, unless there are enough of them or no room is left. Says whether it did. */
function add(x: number, y: number, gesture?: string): boolean {
  const list = points.value;
  const at = list.findIndex((point) => point.x >= x);
  const index = at < 0 ? list.length : at;

  if (list.length >= MAX_POINTS || list[index]?.x === x) {
    return false;
  }

  store(list.toSpliced(index, 0, { x, y }), gesture);
  chosen.value = index;

  return true;
}

/** For keys and fingers: a point on the line, in the middle of the widest gap. */
async function addBetween(): Promise<void> {
  const list = points.value;
  const gaps = list.slice(1).map((point, i) => point.x - list[i]!.x);
  const left = list[gaps.indexOf(Math.max(...gaps))]!;
  const x = left.x + Math.round(Math.max(...gaps) / 2);

  if (add(x, clamp(curveFunction(list)(x / CURVE_TOP) * CURVE_TOP))) {
    await focusChosen();
  }
}

async function focusChosen(): Promise<void> {
  await nextTick();
  chart.value!.querySelectorAll<HTMLElement>(".point")[chosen.value]!.focus();
}

async function remove(): Promise<void> {
  if (canRemove.value) {
    store(points.value.toSpliced(chosen.value, 1));
    chosen.value--;
    await focusChosen();
  }
}

function place(event: PointerEvent): CurvePoint & { near: (point: CurvePoint) => number } {
  const box = chart.value!.getBoundingClientRect();
  const x = (event.clientX - box.left) / box.width;
  const y = 1 - (event.clientY - box.top) / box.height;

  return {
    x: clamp(x * CURVE_TOP),
    y: clamp(y * CURVE_TOP),
    near: (point) =>
      Math.hypot((point.x / CURVE_TOP - x) * box.width, (point.y / CURVE_TOP - y) * box.height),
  };
}

function press(event: PointerEvent): void {
  if (event.button !== 0 || dragging.value) {
    return;
  }

  const { x, y, near } = place(event);
  const distances = points.value.map(near);
  const closest = Math.min(...distances);

  if (closest <= REACH) {
    chosen.value = distances.indexOf(closest);
  } else if (!add(x, y, "curve")) {
    return;
  }

  chart.value!.setPointerCapture(event.pointerId);
  dragging.value = true;
}

function drag(event: PointerEvent): void {
  if (dragging.value && chart.value!.hasPointerCapture(event.pointerId)) {
    const { x, y } = place(event);
    moveTo(x, y, "curve");
  }
}

function nudge(event: KeyboardEvent, x: number, y: number): void {
  const step = event.shiftKey ? 10 : 1;
  const point = points.value[chosen.value]!;
  moveTo(point.x + x * step, point.y + y * step);
}
</script>

<template>
  <div class="curves">
    <div class="segments" role="group" aria-label="Curve">
      <button
        v-for="item in CHANNELS"
        :key="item.key"
        type="button"
        :aria-pressed="channel === item"
        @click="
          channel = item;
          chosen = 0;
        "
      >
        <i :style="{ background: item.color }"></i>{{ item.label }}
      </button>
    </div>
    <div
      ref="chart"
      class="chart"
      data-testid="curve"
      :style="{ '--line-color': channel.color }"
      @pointerdown="press"
      @pointermove="drag"
      @pointerup="endGesture"
      @pointercancel="endGesture"
      @lostpointercapture="endGesture"
      @dblclick="remove"
    >
      <ToneHistogram />
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <path class="grid" d="M25 0V100M50 0V100M75 0V100M0 25H100M0 50H100M0 75H100M0 100 100 0" />
        <path class="line" :d="path" />
      </svg>
      <button
        v-for="(point, index) in points"
        :key="index"
        type="button"
        class="point"
        :class="{ chosen: index === chosen }"
        :aria-label="`Point ${index + 1} of ${points.length}: ${point.x} becomes ${point.y}`"
        :style="{
          left: `${(point.x / CURVE_TOP) * 100}%`,
          top: `${(1 - point.y / CURVE_TOP) * 100}%`,
        }"
        @focus="chosen = index"
        @keydown.left.prevent="nudge($event, -1, 0)"
        @keydown.right.prevent="nudge($event, 1, 0)"
        @keydown.up.prevent="nudge($event, 0, 1)"
        @keydown.down.prevent="nudge($event, 0, -1)"
        @keydown.delete.prevent="remove"
      ></button>
    </div>
    <div class="row">
      <button
        type="button"
        class="link"
        :disabled="points.length >= MAX_POINTS"
        @click="addBetween"
      >
        <AppIcon name="add" />Add point
      </button>
      <button type="button" class="link" :disabled="!canRemove" @click="remove">
        <AppIcon name="trash" />Remove point
      </button>
      <output>{{ points[chosen]!.x }} → {{ points[chosen]!.y }}</output>
    </div>
  </div>
</template>

<style scoped>
.curves {
  --icon: 16px;
  display: grid;
  gap: var(--space-3);
}

i {
  width: var(--space-2);
  height: var(--space-2);
  border-radius: var(--radius-round);
  box-shadow: 0 0 0 1px var(--panel);
}

.chart {
  position: relative;
  height: 240px;
  border-radius: var(--radius-small);
  background: var(--raised);
  box-shadow: inset 0 0 0 1px var(--line);
  cursor: crosshair;
  touch-action: none;
}

.chart svg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  overflow: visible;
}

.chart .histogram {
  opacity: 0.35;
}

path {
  fill: none;
  vector-effect: non-scaling-stroke;
}

.grid {
  stroke: var(--line);
}

.line {
  stroke: var(--line-color);
  stroke-width: 2;
}

.point {
  position: absolute;
  width: var(--space-6);
  height: var(--space-6);
  border-radius: var(--radius-round);
  transform: translate(-50%, -50%);
}

.point::after {
  position: absolute;
  inset: var(--space-2);
  border-radius: var(--radius-round);
  background: var(--panel);
  box-shadow: 0 0 0 2px var(--line-color);
  content: "";
}

.point.chosen::after {
  background: var(--line-color);
}

.row {
  display: flex;
  align-items: center;
  gap: var(--space-4);
}

output {
  margin-left: auto;
  color: var(--muted);
  font: var(--type-caption);
  font-variant-numeric: tabular-nums;
}
</style>
