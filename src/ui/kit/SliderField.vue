<script setup lang="ts">
import { computed, useId } from "vue";
import type { Range } from "../../engine/settings";
import AppIcon from "./AppIcon.vue";

const { label, value, range, neutral, unit, hint, colors } = defineProps<{
  label: string;
  value: number;
  range: Range;
  /** Where the slider starts. */
  neutral: number;
  unit?: string;
  hint?: string;
  colors?: string;
}>();
const emit = defineEmits<{ drag: [value: number]; set: [value: number]; finish: [] }>();
const id = useId();
const position = (at: number) => ((at - range.min) / (range.max - range.min)) * 100;
const track = computed(() => {
  if (colors) {
    return `linear-gradient(to right, ${colors})`;
  }

  // Coloured from where the slider starts to where it is now.
  const ends = [position(neutral), position(value)];
  const [from, to] = [Math.min(...ends), Math.max(...ends)];

  return `linear-gradient(to right, var(--track) ${from}%, var(--accent) ${from}% ${to}%, var(--track) ${to}%)`;
});

function type(event: Event): void {
  const input = event.target as HTMLInputElement;

  // An empty or impossible entry is not a number.
  if (Number.isFinite(input.valueAsNumber)) {
    emit("set", Math.min(range.max, Math.max(range.min, input.valueAsNumber)));
  }

  // Shows the value that is in use, which differs after an empty entry or one outside the range.
  input.value = String(value);
}
</script>

<template>
  <div class="slider">
    <label :for="id">{{ label }}</label>
    <button
      v-if="value !== neutral"
      type="button"
      class="reset"
      :aria-label="`Reset ${label}`"
      @click="$emit('set', neutral)"
    >
      <AppIcon name="reset" />
    </button>
    <span class="number">
      <input
        type="number"
        :aria-label="`${label}, exact value`"
        :min="range.min"
        :max="range.max"
        :step="range.step"
        :value="value"
        @change="type"
      />
      <span v-if="unit" class="unit">{{ unit }}</span>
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
      @input="$emit('drag', ($event.target as HTMLInputElement).valueAsNumber)"
      @change="$emit('finish')"
      @pointerup="$emit('finish')"
      @pointercancel="$emit('finish')"
      @dblclick="$emit('set', neutral)"
    />
    <p v-if="hint" class="hint">{{ hint }}</p>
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
  width: var(--knob);
  height: var(--knob);
  margin-top: calc((4px - var(--knob)) / 2);
  border-radius: var(--radius-round);
  background: var(--ink);
  box-shadow: 0 0 0 var(--ring, 0) var(--halo);
  appearance: none;
}

.range::-moz-range-thumb {
  width: var(--knob);
  height: var(--knob);
  border: 0;
  border-radius: var(--radius-round);
  background: var(--ink);
  box-shadow: 0 0 0 var(--ring, 0) var(--halo);
}

/* Shows that the knob can be taken. */
.range:active,
.range:focus-visible {
  --ring: 3px;
}

@media (hover: hover) {
  .range:hover {
    --ring: 3px;
  }
}

@media (prefers-reduced-motion: no-preference) {
  .range::-webkit-slider-thumb {
    transition: box-shadow var(--quick);
  }

  .range::-moz-range-thumb {
    transition: box-shadow var(--quick);
  }
}
</style>
