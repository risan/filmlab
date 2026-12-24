import { computed } from "vue";
import { turnedSize, WHOLE } from "../engine/crop";
import { active, type ShapedCrop } from "../store";
import { photoSize } from "./engine-host";

export type SocialApp = "instagram" | "tiktok" | "pinterest" | "youtube" | "facebook" | "x";

export interface Shape {
  name: string;
  /** Width by height. Missing when the shape follows from the photo. */
  ratio?: number;
  /** For one use, which only takes it this way up. The others can lie or stand. */
  use?: string;
}

interface SocialShape extends Shape {
  use: string;
  /** Short, because the badges next to it say the rest. */
  label: string;
  apps: SocialApp[];
  ratio: number;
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
export const SOCIAL: SocialShape[] = [
  { apps: ["instagram"], use: "Instagram post", label: "Post", name: "4:5", ratio: 4 / 5 },
  { apps: ["instagram"], use: "Instagram tall", label: "Tall", name: "3:4", ratio: 3 / 4 },
  {
    apps: ["instagram", "tiktok"],
    use: "Instagram and TikTok story",
    label: "Story",
    name: "9:16",
    ratio: 9 / 16,
  },
  { apps: ["instagram"], use: "Instagram wide", label: "Wide", name: "1.91:1", ratio: 1.91 },
  { apps: ["pinterest"], use: "Pinterest pin", label: "Pin", name: "2:3", ratio: 2 / 3 },
  { apps: ["facebook"], use: "Facebook cover", label: "Cover", name: "2.7:1", ratio: 851 / 315 },
  { apps: ["x"], use: "X header", label: "Header", name: "3:1", ratio: 3 },
  { apps: ["youtube"], use: "YouTube thumbnail", label: "Thumbnail", name: "16:9", ratio: 16 / 9 },
];

export const idOf = ({ use, name }: Shape): string => use ?? name;

export const crop = computed<ShapedCrop>(() => active.value?.crop ?? WHOLE);
export const shape = computed(
  () => [...SHAPES, ...SOCIAL].find((item) => idOf(item) === crop.value.shape) ?? FREE,
);

/** Whether a shape can lie or stand. A square is the same both ways. */
export const hasDirection = ({ ratio: wide, use }: Shape): boolean => !!wide && wide !== 1 && !use;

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
