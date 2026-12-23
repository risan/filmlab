<script setup lang="ts">
import { computed, useId } from "vue";
import type { Control } from "../controls";
import { DEFAULTS, RANGES } from "../engine/settings";
import { change, dragging, endGesture, settings } from "../store";

const { control } = defineProps<{ control: Control }>();
const id = useId();
const range = computed(() => RANGES[control.key]);
const value = computed(() => settings.value[control.key]);
const neutral = computed(() => DEFAULTS[control.key]);
const position = (at: number) =>
  ((at - range.value.min) / (range.value.max - range.value.min)) * 100;
const track = computed(() => {
  const [from, to] = [position(neutral.value), position(value.value)];

  return {
    "--from": `${Math.min(from, to)}%`,
    "--to": `${Math.max(from, to)}%`,
    "--neutral": `${from}%`,
  };
});

function set(event: Event, gesture?: string): void {
  const next = (event.target as HTMLInputElement).valueAsNumber;

  // An empty or impossible entry is not a number.
  if (Number.isFinite(next)) {
    const { min, max } = range.value;
    change({ [control.key]: Math.min(max, Math.max(min, next)) }, gesture);
  }
}

function drag(event: Event): void {
  dragging.value = true;
  set(event, control.key);
}

function finish(): void {
  dragging.value = false;
  endGesture();
}

function type(event: Event): void {
  set(event);
  // Shows the value that is in use, which differs after an empty entry or one outside the range.
  (event.target as HTMLInputElement).value = String(value.value);
}
</script>

<template>
  <div class="slider">
    <label :for="id">{{ control.label }}</label>
    <button
      v-if="value !== neutral"
      type="button"
      class="reset"
      @click="change({ [control.key]: neutral })"
    >
      Reset<span class="visually-hidden"> {{ control.label }}</span>
    </button>
    <span class="number">
      <input
        type="number"
        :aria-label="`${control.label}, exact value`"
        :min="range.min"
        :max="range.max"
        :step="range.step"
        :value="value"
        @change="type"
      />
      <span v-if="control.unit" class="unit">{{ control.unit }}</span>
    </span>
    <input
      :id="id"
      class="range"
      type="range"
      :min="range.min"
      :max="range.max"
      :step="range.step"
      :value="value"
      :style="track"
      @input="drag"
      @change="finish"
      @pointerup="finish"
      @dblclick="change({ [control.key]: neutral })"
    />
    <p v-if="control.hint" class="hint">{{ control.hint }}</p>
  </div>
</template>

<style scoped>
.slider {
  display: grid;
  grid-template-columns: 1fr auto auto;
  align-items: center;
  column-gap: 8px;
}

.reset {
  min-height: 24px;
  padding: 0 4px;
  color: var(--muted);
  font-size: 13px;
  text-decoration: underline;
}

.number {
  display: inline-flex;
  align-items: baseline;
  gap: 3px;
  font-variant-numeric: tabular-nums;
}

.number input {
  width: 48px;
  padding: 2px 0;
  border: 0;
  border-radius: 4px;
  background: none;
  text-align: right;
  appearance: textfield;
}

.number input::-webkit-inner-spin-button {
  display: none;
}

.unit {
  color: var(--muted);
  font-size: 13px;
}

.range {
  grid-column: 1 / -1;
  width: 100%;
  height: 28px;
  margin: 0;
  background: none;
  appearance: none;
  cursor: pointer;
  /* A phone must still scroll when a finger moves up or down over a slider. */
  touch-action: pan-y;
}

.range::-webkit-slider-runnable-track {
  height: 4px;
  border-radius: 2px;
  background: linear-gradient(
    to right,
    var(--track) var(--from),
    var(--film) var(--from) var(--to),
    var(--track) var(--to)
  );
}

.range::-moz-range-track {
  height: 4px;
  border-radius: 2px;
  background: linear-gradient(
    to right,
    var(--track) var(--from),
    var(--film) var(--from) var(--to),
    var(--track) var(--to)
  );
}

.range::-webkit-slider-thumb {
  width: 18px;
  height: 18px;
  margin-top: -7px;
  border: 2px solid var(--panel);
  border-radius: 50%;
  background: var(--ink);
  appearance: none;
}

.range::-moz-range-thumb {
  width: 14px;
  height: 14px;
  border: 2px solid var(--panel);
  border-radius: 50%;
  background: var(--ink);
}

.hint {
  grid-column: 1 / -1;
  color: var(--muted);
  font-size: 13px;
}
</style>
