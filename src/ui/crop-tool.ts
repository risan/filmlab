import { computed, ref, shallowRef, watch } from "vue";
import { turnedSize, WHOLE } from "../engine/crop";
import { active, activeId } from "../store";
import { photoSize } from "./engine-host";

export interface Shape {
  name: string;
  /** Width by height. Missing when the shape follows from the photo. */
  ratio?: number;
  /** For one use, which only takes it this way up. The others can lie or stand. */
  use?: string;
}

export const [FREE, ORIGINAL]: [Shape, Shape] = [{ name: "Free" }, { name: "Original" }];
export const SHAPES: Shape[] = [
  FREE,
  ORIGINAL,
  { name: "1:1", ratio: 1 },
  { name: "5:4", ratio: 5 / 4 },
  { name: "4:3", ratio: 4 / 3 },
  { name: "3:2", ratio: 3 / 2 },
  { name: "16:9", ratio: 16 / 9 },
];
/** What the apps show without cutting anything off, checked in December 2026. A square fits almost all of them. */
export const SOCIAL: Shape[] = [
  { use: "Instagram post", name: "4:5", ratio: 4 / 5 },
  { use: "Instagram tall", name: "3:4", ratio: 3 / 4 },
  { use: "Instagram story", name: "9:16, Reel, TikTok", ratio: 9 / 16 },
  { use: "Instagram wide", name: "1.91:1", ratio: 1.91 },
  { use: "Pinterest pin", name: "2:3", ratio: 2 / 3 },
  { use: "YouTube", name: "16:9, thumbnail", ratio: 16 / 9 },
  { use: "Facebook cover", name: "2.7:1", ratio: 851 / 315 },
  { use: "X header", name: "3:1", ratio: 3 },
];

export const shape = shallowRef<Shape>(FREE);
export const tall = ref(false);
export const crop = computed(() => active.value?.crop ?? WHOLE);

/** Width by height in pixels that the crop has to keep, if any. */
export const ratio = computed(() => {
  const { ratio: wide, use } = shape.value;

  if (wide) {
    return tall.value && !use ? 1 / wide : wide;
  }

  if (shape.value === ORIGINAL && photoSize.value) {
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
      shape.value = FREE;
    }
  }
});

// Another photo has a crop of its own, which may have any shape.
watch(activeId, () => {
  shape.value = FREE;
});
