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
  withSize,
  type Crop,
} from "../engine/crop";
import { active, dragging, endGesture, setCrop } from "../store";
import { crop, FREE, idOf, ratioOf, shape, SHAPES, SOCIAL, type Shape } from "./crop-tool";
import { photoSize } from "./engine-host";
import AppBadge from "./kit/AppBadge.vue";
import AppIcon from "./kit/AppIcon.vue";
import SliderField from "./kit/SliderField.vue";

const ANGLES = { min: -MAX_ANGLE, max: MAX_ANGLE, step: 0.1 };
const result = computed(() => photoSize.value && framing(crop.value, photoSize.value));
const isWhole = computed(
  () =>
    shape.value === FREE &&
    (Object.keys(WHOLE) as (keyof Crop)[]).every((key) => crop.value[key] === WHOLE[key]),
);

function fit(item: Shape, tall: boolean): void {
  const wanted = ratioOf(item, tall);
  setCrop({
    ...(wanted ? withRatio(crop.value, wanted, photoSize.value!) : crop.value),
    shape: item === FREE ? undefined : idOf(item),
    tall: item === FREE ? undefined : tall,
  });
}

function choose(item: Shape): void {
  const { width, height } = turnedSize(crop.value, photoSize.value!);
  fit(item, height > width);
}

/** Turning to the left is the same as three turns to the right. */
function turn(times: number): void {
  let next = crop.value;

  for (let i = 0; i < times; i++) {
    next = turned(next);
  }

  // A story stays upright, whichever way the photo is turned.
  setCrop(
    shape.value.use
      ? withSize(next, crop.value, photoSize.value!)
      : { ...next, tall: shape.value === FREE ? undefined : !crop.value.tall },
  );
}

function straighten(angle: number): void {
  dragging.value = true;
  setCrop({ ...crop.value, angle }, "angle");
}

function reset(): void {
  setCrop({ ...WHOLE });
}
</script>

<template>
  <h2>Crop</h2>
  <p class="intro">Only for the open photo. You can change it again at any time.</p>
  <fieldset v-if="active" :disabled="!photoSize">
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
      @finish="endGesture"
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
        v-if="shape.ratio && shape.ratio !== 1 && !shape.use"
        class="segments"
        role="group"
        aria-label="Direction"
      >
        <button type="button" :aria-pressed="!crop.tall" @click="fit(shape, false)">Wide</button>
        <button type="button" :aria-pressed="crop.tall" @click="fit(shape, true)">Tall</button>
      </div>
      <h3 id="social">For social media</h3>
      <div class="shapes" role="group" aria-labelledby="social">
        <button
          v-for="item in SOCIAL"
          :key="item.use"
          type="button"
          class="chip social"
          :title="item.use"
          :aria-label="`${item.use} ${item.name}`"
          :aria-pressed="shape === item"
          @click="choose(item)"
        >
          <AppBadge v-for="app in item.apps" :key="app" :app="app" />
          {{ item.label }} <span class="hint">{{ item.name }}</span>
        </button>
      </div>
      <p v-if="result" class="hint">{{ result.width }} × {{ result.height }} pixels</p>
    </section>
    <button type="button" class="link" :disabled="isWhole" @click="reset">
      <AppIcon name="reset" />Reset crop
    </button>
  </fieldset>
</template>

<style scoped>
.intro {
  margin-top: var(--space-half);
  color: var(--muted);
}

fieldset {
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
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

.social {
  padding: 0 var(--space-2);
}

.link {
  --icon: 16px;
}
</style>
