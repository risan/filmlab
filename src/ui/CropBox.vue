<script setup lang="ts">
import { computed, onBeforeUnmount, useTemplateRef } from "vue";
import { moved, resized, turnedSize, type Crop, type Grip } from "../engine/crop";
import { dragging, endGesture, setCrop } from "../store";
import { crop, ratio } from "./crop-tool";
import { photoSize } from "./engine-host";

const GRIPS: { grip: Grip; name: string }[] = [
  { grip: [-1, -1], name: "Top left corner" },
  { grip: [0, -1], name: "Top edge" },
  { grip: [1, -1], name: "Top right corner" },
  { grip: [1, 0], name: "Right edge" },
  { grip: [1, 1], name: "Bottom right corner" },
  { grip: [0, 1], name: "Bottom edge" },
  { grip: [-1, 1], name: "Bottom left corner" },
  { grip: [-1, 0], name: "Left edge" },
];
const KEY_STEP = 0.01;

const whole = useTemplateRef<HTMLDivElement>("whole");
/** The drag that is going on. `last` is the crop that it made, to notice when something else changes it. */
let start: { crop: Crop; last: Crop; grip?: Grip; x: number; y: number; id: number } | undefined;

const percent = (value: number) => `${value * 100}%`;
const box = computed(() => ({
  left: percent(crop.value.x),
  top: percent(crop.value.y),
  width: percent(crop.value.width),
  height: percent(crop.value.height),
}));
/**
 * Where a grip can be touched along one side: half a finger outside of the box, and at most a quarter of the box inside.
 * The middle always stays free for moving.
 */
function reach(side: -1 | 0 | 1, start: string, end: string, size: string): Record<string, string> {
  const inside = "min(var(--control) / 2, 25%)";

  if (side === 0) {
    return { [start]: `calc(50% - ${inside})`, [size]: "min(var(--control), 50%)" };
  }

  return {
    [side < 0 ? start : end]: "calc(var(--control) / -2)",
    [size]: `calc(var(--control) / 2 + ${inside})`,
  };
}

/** The shape to keep, in shares of the photo. */
const shares = computed(() => {
  if (!ratio.value || !photoSize.value) {
    return undefined;
  }

  const { width, height } = turnedSize(crop.value, photoSize.value);

  return (ratio.value * height) / width;
});

/** The crop after a grip, or all of it, was moved by a share of the photo. */
function after(from: Crop, grip: Grip | undefined, x: number, y: number): Crop {
  if (!grip) {
    return moved(from, from.x + x, from.y + y);
  }

  const edge = {
    x: from.x + (grip[0] > 0 ? from.width : 0) + x,
    y: from.y + (grip[1] > 0 ? from.height : 0) + y,
  };

  return resized(from, grip, edge, shares.value);
}

function press(event: PointerEvent, grip?: Grip): void {
  if (event.button === 0 && !start) {
    start = {
      crop: crop.value,
      last: crop.value,
      grip,
      x: event.clientX,
      y: event.clientY,
      id: event.pointerId,
    };
    whole.value!.setPointerCapture(event.pointerId);
    dragging.value = true;
  }
}

function drag(event: PointerEvent): void {
  // Undo by key, for example. The rest of the drag would mix the old crop with the new shape.
  if (start && start.last !== crop.value) {
    start = undefined;
  }

  if (start?.id === event.pointerId) {
    const { width, height } = whole.value!.getBoundingClientRect();
    const x = (event.clientX - start.x) / width;
    const y = (event.clientY - start.y) / height;
    setCrop(after(start.crop, start.grip, x, y), "crop");
    start.last = crop.value;
  }
}

function finish(event: PointerEvent): void {
  if (start?.id === event.pointerId) {
    start = undefined;
    endGesture();
  }
}

onBeforeUnmount(() => {
  if (start) {
    endGesture();
  }
});

function nudge(event: KeyboardEvent, grip?: Grip): void {
  const steps: Record<string, [number, number]> = {
    ArrowLeft: [-KEY_STEP, 0],
    ArrowRight: [KEY_STEP, 0],
    ArrowUp: [0, -KEY_STEP],
    ArrowDown: [0, KEY_STEP],
  };
  const step = steps[event.key];

  if (step) {
    event.preventDefault();
    setCrop(after(crop.value, grip, ...step));
  }
}
</script>

<template>
  <div
    ref="whole"
    class="whole"
    @pointerdown="press($event)"
    @pointermove="drag"
    @pointerup="finish"
    @pointercancel="finish"
    @lostpointercapture="finish"
  >
    <div
      class="box"
      data-testid="crop"
      role="group"
      aria-label="Part to keep. The arrow keys move it."
      tabindex="0"
      :style="box"
      @pointerdown.stop="press($event)"
      @keydown.self="nudge($event)"
    >
      <button
        v-for="{ grip, name } in GRIPS"
        :key="name"
        type="button"
        class="grip"
        :class="{
          left: grip[0] < 0,
          right: grip[0] > 0,
          top: grip[1] < 0,
          bottom: grip[1] > 0,
        }"
        :aria-label="name"
        :style="{
          ...reach(grip[0], 'left', 'right', 'width'),
          ...reach(grip[1], 'top', 'bottom', 'height'),
          cursor: !grip[0]
            ? 'ns-resize'
            : !grip[1]
              ? 'ew-resize'
              : grip[0] === grip[1]
                ? 'nwse-resize'
                : 'nesw-resize',
        }"
        @pointerdown.stop="press($event, grip)"
        @keydown="nudge($event, grip)"
      ></button>
    </div>
  </div>
</template>

<style scoped>
/* What is cut off can be dragged too. On a small crop, a finger would only find the grips. */
.whole {
  position: absolute;
  inset: 0;
  cursor: move;
  pointer-events: auto;
  touch-action: none;
}

.box {
  position: absolute;
  /* Lines at each third, to place things by. */
  background:
    linear-gradient(90deg, #0000 calc(100% - 1px), var(--crop-line) 0) 0 0 / calc(100% / 3) 100%,
    linear-gradient(#0000 calc(100% - 1px), var(--crop-line) 0) 0 0 / 100% calc(100% / 3);
  /* Darkens what will be cut off. The viewer hides the rest of this very wide shadow. */
  box-shadow:
    0 0 0 1px var(--on-photo),
    0 0 0 100vmax var(--backdrop);
  cursor: move;
}

.grip {
  position: absolute;
  touch-action: none;
}

/* The mark lies inside of the box, because at the edge of the photo there may be no room outside. */
.grip::after {
  position: absolute;
  inset: 0;
  width: 24px;
  height: 24px;
  max-width: 100%;
  max-height: 100%;
  margin: auto;
  border-radius: var(--space-half);
  background: var(--on-photo);
  box-shadow: var(--photo-shadow);
  content: "";
}

.left::after {
  right: auto;
  left: calc(var(--control) / 2);
}

.right::after {
  right: calc(var(--control) / 2);
  left: auto;
}

.top::after {
  top: calc(var(--control) / 2);
  bottom: auto;
}

.bottom::after {
  top: auto;
  bottom: calc(var(--control) / 2);
}

.left::after,
.right::after {
  width: 4px;
}

.top::after,
.bottom::after {
  height: 4px;
}

.left.top::after,
.left.bottom::after,
.right.top::after,
.right.bottom::after {
  width: 12px;
  height: 12px;
}
</style>
