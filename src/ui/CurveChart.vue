<script setup lang="ts">
import { computed, ref, useId } from "vue";

export interface Series {
  name: string;
  color: string;
  /** One value per x position. Missing values break the line. */
  values: (number | null)[];
}

const {
  title,
  about,
  x,
  series,
  xLabel,
  yLabel,
  xTicks,
  digits = 2,
} = defineProps<{
  title: string;
  about: string;
  x: number[];
  series: Series[];
  xLabel: string;
  yLabel: string;
  xTicks: number[];
  digits?: number;
}>();

const WIDTH = 320;
const HEIGHT = 168;
const LEFT = 30;
const RIGHT = 306;
const TOP = 12;
const BOTTOM = 134;
const TABLE_ROWS = 12;

const id = useId();
const picked = ref<number>();
const bounds = computed(() => {
  const all = series.flatMap((line) => line.values.filter((value) => value !== null));
  const step = Math.max(...all) - Math.min(0, ...all) > 2 ? 1 : 0.5;

  return {
    min: Math.min(0, Math.floor(Math.min(...all) / step) * step),
    max: Math.ceil(Math.max(...all) / step) * step,
    step,
  };
});
const yTicks = computed(() => {
  const { min, max, step } = bounds.value;

  return Array.from({ length: Math.round((max - min) / step) + 1 }, (_, i) => min + i * step);
});
const px = (value: number) => LEFT + ((value - x[0]!) / (x.at(-1)! - x[0]!)) * (RIGHT - LEFT);
const py = (value: number) =>
  BOTTOM - ((value - bounds.value.min) / (bounds.value.max - bounds.value.min)) * (BOTTOM - TOP);
const paths = computed(() =>
  series.map((line) => {
    let path = "";
    let drawing = false;

    line.values.forEach((value, i) => {
      if (value === null) {
        drawing = false;

        return;
      }

      path += `${drawing ? "L" : "M"}${px(x[i]!).toFixed(1)} ${py(value).toFixed(1)}`;
      drawing = true;
    });

    return path;
  }),
);
const rows = computed(() =>
  Array.from({ length: TABLE_ROWS }, (_, i) => Math.round((i / (TABLE_ROWS - 1)) * (x.length - 1))),
);
const show = (value: number | null | undefined) =>
  value === null || value === undefined ? "–" : value.toFixed(digits);

function point(event: PointerEvent): void {
  const box = (event.currentTarget as SVGElement).getBoundingClientRect();
  const position = ((event.clientX - box.left) / box.width) * WIDTH;
  const share = (position - LEFT) / (RIGHT - LEFT);
  picked.value = Math.round(Math.min(1, Math.max(0, share)) * (x.length - 1));
}

function step(by: number): void {
  picked.value = Math.min(
    x.length - 1,
    Math.max(0, (picked.value ?? Math.floor(x.length / 2)) + by),
  );
}
</script>

<template>
  <figure :aria-labelledby="id">
    <figcaption>
      <h3 :id="id">{{ title }}</h3>
      <p>{{ about }}</p>
    </figcaption>
    <div class="key">
      <span v-for="line in series" :key="line.name">
        <i :style="{ background: line.color }"></i>{{ line.name }}
        <b v-if="picked !== undefined">{{ show(line.values[picked]) }}</b>
      </span>
      <span v-if="picked !== undefined" class="at"
        >at <b>{{ x[picked]!.toFixed(x[picked]! > 100 ? 0 : 1) }}</b></span
      >
    </div>
    <svg
      :viewBox="`0 0 ${WIDTH} ${HEIGHT}`"
      tabindex="0"
      role="img"
      :aria-label="`${title}. Use the arrow keys to read values.`"
      @pointermove="point"
      @pointerdown="point"
      @pointerleave="picked = undefined"
      @blur="picked = undefined"
      @keydown.left.prevent="step(-4)"
      @keydown.right.prevent="step(4)"
    >
      <g class="grid">
        <g v-for="tick in yTicks" :key="tick">
          <line :x1="LEFT" :x2="RIGHT" :y1="py(tick)" :y2="py(tick)" />
          <text :x="LEFT - 5" :y="py(tick) + 3.5" text-anchor="end">{{ tick }}</text>
        </g>
        <text
          v-for="tick in xTicks"
          :key="tick"
          :x="px(tick)"
          :y="BOTTOM + 14"
          text-anchor="middle"
        >
          {{ tick }}
        </text>
        <text :x="(LEFT + RIGHT) / 2" :y="HEIGHT - 4" text-anchor="middle">{{ xLabel }}</text>
        <text :x="LEFT" :y="TOP - 4">{{ yLabel }}</text>
      </g>
      <path
        v-for="(path, i) in paths"
        :key="series[i]!.name"
        :d="path"
        :stroke="series[i]!.color"
        class="line"
      />
      <g v-if="picked !== undefined">
        <line class="cross" :x1="px(x[picked]!)" :x2="px(x[picked]!)" :y1="TOP" :y2="BOTTOM" />
        <template v-for="line in series" :key="line.name">
          <circle
            v-if="line.values[picked] !== null"
            :cx="px(x[picked]!)"
            :cy="py(line.values[picked]!)"
            r="4"
            :fill="line.color"
            class="dot"
          />
        </template>
      </g>
    </svg>
    <details>
      <summary>Show numbers</summary>
      <table>
        <thead>
          <tr>
            <th scope="col">{{ xLabel }}</th>
            <th v-for="line in series" :key="line.name" scope="col">{{ line.name }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in rows" :key="row">
            <th scope="row">{{ x[row]!.toFixed(x[row]! > 100 ? 0 : 1) }}</th>
            <td v-for="line in series" :key="line.name">{{ show(line.values[row]) }}</td>
          </tr>
        </tbody>
      </table>
    </details>
  </figure>
</template>

<style scoped>
figure {
  margin: 0;
}

h3 {
  font: var(--type-label);
}

figcaption p,
.key {
  color: var(--muted);
  font: var(--type-caption);
}

.key {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-half) var(--space-3);
  margin-top: var(--space-2);
  min-height: var(--space-4);
  font-variant-numeric: tabular-nums;
}

.key b {
  color: var(--ink);
}

.key i {
  display: inline-block;
  width: 12px;
  height: 2px;
  margin-right: var(--space-1);
  vertical-align: middle;
}

.at {
  margin-left: auto;
}

svg {
  display: block;
  width: 100%;
  cursor: crosshair;
  touch-action: pan-y;
}

.grid line {
  stroke: var(--line);
}

.grid text {
  fill: var(--muted);
  font: var(--type-micro);
  font-weight: 400;
}

.line {
  fill: none;
  stroke-linecap: round;
  stroke-linejoin: round;
  stroke-width: 2;
}

.cross {
  stroke: var(--muted);
}

.dot {
  stroke: var(--panel);
  stroke-width: 2;
}

summary {
  color: var(--muted);
  font: var(--type-caption);
  cursor: pointer;
}

table {
  width: 100%;
  border-collapse: collapse;
  font: var(--type-caption);
  font-variant-numeric: tabular-nums;
}

th,
td {
  padding: var(--space-half) var(--space-1);
  border-bottom: 1px solid var(--line);
  font-weight: 400;
  text-align: right;
}
</style>
