import { computed, ref, shallowRef, watch } from "vue";
import { turnedSize, WHOLE } from "../engine/crop";
import { active, activeId } from "../store";
import { photoSize } from "./engine-host";

/** Shapes to crop to, as width by height of the wide version. */
export const SHAPES = [
  { name: "Free" },
  { name: "Original" },
  { name: "1:1", ratio: 1 },
  { name: "5:4", ratio: 5 / 4 },
  { name: "4:3", ratio: 4 / 3 },
  { name: "3:2", ratio: 3 / 2 },
  { name: "16:9", ratio: 16 / 9 },
] as const;
export type Shape = (typeof SHAPES)[number];

export const shape = shallowRef<Shape>(SHAPES[0]);
export const tall = ref(false);
export const crop = computed(() => active.value?.crop ?? WHOLE);

/** Width by height in pixels that the crop has to keep, if any. */
export const ratio = computed(() => {
  if ("ratio" in shape.value) {
    return tall.value ? 1 / shape.value.ratio : shape.value.ratio;
  }

  if (shape.value.name === "Original" && photoSize.value) {
    const { width, height } = turnedSize(crop.value, photoSize.value);

    return width / height;
  }

  return undefined;
});

/** Whether the crop has the chosen shape. */
function fits(): boolean {
  if (!ratio.value || !photoSize.value) {
    return true;
  }

  const { width, height } = turnedSize(crop.value, photoSize.value);
  const actual = (crop.value.width * width) / (crop.value.height * height);

  return Math.abs(actual / ratio.value - 1) < 0.01;
}

// Undo can bring back a crop that has another shape, or lies on its side.
watch(crop, () => {
  if (!fits()) {
    tall.value = !tall.value;

    if (!fits()) {
      shape.value = SHAPES[0];
    }
  }
});

// Another photo has a crop of its own, which may have any shape.
watch(activeId, () => {
  shape.value = SHAPES[0];
});
