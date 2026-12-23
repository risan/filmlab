<script setup lang="ts">
import { computed } from "vue";
import {
  framing,
  MAX_ANGLE,
  mirrored,
  turned,
  turnedSize,
  WHOLE,
  withRatio,
  type Crop,
} from "../engine/crop";
import { active, dragging, endGesture, setCrop } from "../store";
import { crop, ratio, shape, SHAPES, tall, type Shape } from "./crop-tool";
import { photoSize } from "./engine-host";
import AppIcon from "./kit/AppIcon.vue";
import SliderField from "./kit/SliderField.vue";

const ANGLES = { min: -MAX_ANGLE, max: MAX_ANGLE, step: 0.1 };
const result = computed(() => photoSize.value && framing(crop.value, photoSize.value));
const isWhole = computed(() =>
  (Object.keys(WHOLE) as (keyof Crop)[]).every((key) => crop.value[key] === WHOLE[key]),
);

function fitShape(): void {
  if (ratio.value && photoSize.value) {
    setCrop(withRatio(crop.value, ratio.value, photoSize.value));
  }
}

function choose(next: Shape): void {
  if (photoSize.value) {
    const { width, height } = turnedSize(crop.value, photoSize.value);
    tall.value = height > width;
  }

  shape.value = next;
  fitShape();
}

function orient(next: boolean): void {
  tall.value = next;
  fitShape();
}

/** Turning to the left is the same as three turns to the right. */
function turn(times: number): void {
  let next = crop.value;

  for (let i = 0; i < times; i++) {
    next = turned(next);
  }

  tall.value = !tall.value;
  setCrop(next);
}

function straighten(angle: number): void {
  dragging.value = true;
  setCrop({ ...crop.value, angle }, "angle");
}

function finish(): void {
  dragging.value = false;
  endGesture();
}

function reset(): void {
  shape.value = SHAPES[0];
  setCrop({ ...WHOLE });
}
</script>

<template>
  <h2>Crop</h2>
  <p class="intro">Only for the open photo. You can change it again at any time.</p>
  <template v-if="active">
    <div class="turns">
      <button type="button" class="button" aria-label="Turn left" @click="turn(3)">
        <AppIcon name="turnLeft" />Left
      </button>
      <button type="button" class="button" aria-label="Turn right" @click="turn(1)">
        <AppIcon name="turnRight" />Right
      </button>
      <button type="button" class="button" @click="setCrop(mirrored(crop))">
        <AppIcon name="mirror" />Mirror
      </button>
    </div>
    <SliderField
      label="Straighten"
      :value="crop.angle"
      :range="ANGLES"
      :neutral="0"
      unit="°"
      @drag="straighten"
      @set="setCrop({ ...crop, angle: $event })"
      @finish="finish"
    />
    <section>
      <h3>Shape</h3>
      <div class="shapes" role="group" aria-label="Shape">
        <button
          v-for="item in SHAPES"
          :key="item.name"
          type="button"
          class="chip"
          :aria-pressed="shape === item"
          @click="choose(item)"
        >
          {{ item.name }}
        </button>
      </div>
      <div
        v-if="'ratio' in shape && shape.ratio !== 1"
        class="segments"
        role="group"
        aria-label="Direction"
      >
        <button type="button" :aria-pressed="!tall" @click="orient(false)">Wide</button>
        <button type="button" :aria-pressed="tall" @click="orient(true)">Tall</button>
      </div>
      <p v-if="result" class="hint">{{ result.width }} × {{ result.height }} pixels</p>
    </section>
    <button type="button" class="link" :disabled="isWhole" @click="reset">
      <AppIcon name="reset" />Reset crop
    </button>
  </template>
</template>

<style scoped>
.intro {
  margin-top: var(--space-half);
  color: var(--muted);
}

.turns {
  display: grid;
  gap: var(--space-2);
  margin: var(--space-4) 0;
  grid-template-columns: repeat(3, 1fr);
}

section {
  display: grid;
  gap: var(--space-3);
  margin: var(--space-5) 0 var(--space-4);
}

.shapes {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}

.link {
  --icon: 16px;
}
</style>
