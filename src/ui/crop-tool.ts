import { computed } from "vue";
import { turnedSize, WHOLE } from "../engine/crop";
import { active, type ShapedCrop } from "../store";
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

export const idOf = ({ use, name }: Shape): string => use ?? name;

export const crop = computed<ShapedCrop>(() => active.value?.crop ?? WHOLE);
export const shape = computed(
  () => [...SHAPES, ...SOCIAL].find((item) => idOf(item) === crop.value.shape) ?? FREE,
);

/** Width by height in pixels that a crop with this shape has to keep, if any. */
export function ratioOf(item: Shape, tall = false): number | undefined {
  if (item.ratio) {
    return tall && !item.use ? 1 / item.ratio : item.ratio;
  }

  if (item === ORIGINAL && photoSize.value) {
    const { width, height } = turnedSize(crop.value, photoSize.value);

    return width / height;
  }

  return undefined;
}

export const ratio = computed(() => ratioOf(shape.value, crop.value.tall));
