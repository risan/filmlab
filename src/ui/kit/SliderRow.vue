<script setup lang="ts">
import { computed, useId } from "vue";
import type { Control } from "../../controls";
import { DEFAULTS, RANGES } from "../../engine/settings";
import { change, dragging, endGesture, settings } from "../../store";
import AppIcon from "./AppIcon.vue";

const { control } = defineProps<{ control: Control }>();
const id = useId();
const range = computed(() => RANGES[control.key]);
const value = computed(() => settings.value[control.key]);
const neutral = computed(() => DEFAULTS[control.key]);
const position = (at: number) =>
  ((at - range.value.min) / (range.value.max - range.value.min)) * 100;
const track = computed(() => {
  if (control.colors) {
    return `linear-gradient(to right, ${control.colors.join(", ")})`;
  }

  // Coloured from where the slider starts to where it is now.
  const ends = [position(neutral.value), position(value.value)];
  const [from, to] = [Math.min(...ends), Math.max(...ends)];

  return `linear-gradient(to right, var(--track) ${from}%, var(--accent) ${from}% ${to}%, var(--track) ${to}%)`;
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
      :aria-label="`Reset ${control.label}`"
      @click="change({ [control.key]: neutral })"
    >
      <AppIcon name="reset" />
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
      :style="{ '--fill': track }"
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
  --icon: 16px;
  display: grid;
  grid-template-columns: 1fr auto auto;
  align-items: center;
  column-gap: var(--space-1);
}

.reset {
  display: grid;
  width: var(--space-6);
  height: var(--space-5);
  place-items: center;
  border-radius: var(--radius-small);
  color: var(--muted);
}

.reset:hover {
  color: var(--ink);
}

.number {
  display: inline-flex;
  align-items: baseline;
  gap: var(--space-half);
  font-variant-numeric: tabular-nums;
}

.number input {
  width: 48px;
  height: var(--space-5);
  padding: 0 var(--space-half);
  border: 0;
  border-radius: var(--radius-small);
  background: none;
  font: var(--type-field);
  text-align: right;
  appearance: textfield;
}

.number input:hover {
  background: var(--raised);
}

.number input::-webkit-inner-spin-button {
  display: none;
}

.unit {
  color: var(--muted);
  font: var(--type-caption);
}

.range {
  grid-column: 1 / -1;
  width: 100%;
  height: var(--slider);
  margin: 0;
  background: none;
  appearance: none;
  cursor: pointer;
  /* A phone must still scroll when a finger moves up or down over a slider. */
  touch-action: pan-y;
}

.range::-webkit-slider-runnable-track {
  height: 4px;
  border-radius: var(--radius-round);
  background: var(--fill);
}

.range::-moz-range-track {
  height: 4px;
  border-radius: var(--radius-round);
  background: var(--fill);
}

.range::-webkit-slider-thumb {
  width: 16px;
  height: 16px;
  margin-top: -6px;
  border: 2px solid var(--panel);
  border-radius: var(--radius-round);
  background: var(--ink);
  appearance: none;
}

.range::-moz-range-thumb {
  width: 12px;
  height: 12px;
  border: 2px solid var(--panel);
  border-radius: var(--radius-round);
  background: var(--ink);
}
</style>
