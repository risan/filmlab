import { computed, reactive, ref, toRaw, watch } from "vue";
import type { Settings } from "./engine/settings";
import { filmCard } from "./films";
import { dayOf, makeFrame, type Border } from "./frame";
import type { Frame } from "./io/export";
import {
  active,
  isKeeper,
  photos,
  readStorage,
  settings,
  writeStorage,
  type PhotoItem,
} from "./store";
import type { Choice } from "./ui/kit/SelectField.vue";

export const BORDERS: Choice<Border>[] = [
  { value: "none", name: "None" },
  { value: "white", name: "White", detail: "Like a photo print" },
  { value: "film", name: "Edge of the film", detail: "With the name of the film" },
];
type Stamp = "none" | "taken" | "own";
export const STAMPS: Choice<Stamp>[] = [
  { value: "none", name: "None" },
  { value: "taken", name: "Day of the photo", detail: "As the camera wrote it into the file" },
  { value: "own", name: "Another day", detail: "The same for all photos that you save" },
];

interface Finish {
  border: Border;
  stamp: Stamp;
  ownDay: string;
}

const KEY = "filmlab.finish";

function savedFinish(): Finish {
  const now = new Date();
  /** Today, where this person is. */
  const today = new Date(now.getTime() - now.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 10);

  try {
    const saved = JSON.parse(readStorage(KEY) ?? "{}") as Partial<Finish>;
    const stamp = STAMPS.find(({ value }) => value === saved.stamp)?.value ?? "none";
    const isDay = /^\d{4}-\d\d-\d\d$/.test(String(saved.ownDay));

    return {
      border: BORDERS.find(({ value }) => value === saved.border)?.value ?? "none",
      stamp,
      ownDay: stamp === "own" && isDay ? saved.ownDay! : today,
    };
  } catch {
    return { border: "none", stamp: "none", ownDay: today };
  }
}

/** What is added to all pictures when they are saved. */
export const finish = reactive(savedFinish());
watch(finish, () => {
  if (isKeeper()) {
    writeStorage(KEY, JSON.stringify(finish));
  }
});

export const numberOf = (photo: PhotoItem) => photos.value.indexOf(photo) + 1;

export function frameOf(
  number: number,
  { film, format }: Pick<Settings, "film" | "format">,
  border: Border,
  date?: string,
): Frame | undefined {
  const { fullName, group } = filmCard(film);

  return makeFrame({
    border,
    date,
    film: fullName,
    mono: group === "Black and white",
    format,
    number,
  });
}

/** The day that goes on the open photo. */
export const shownDay = ref<string>();
/** The day of the photo is wanted, but its file has none. */
export const isUndated = ref(false);

watch(
  [() => active.value?.id, () => active.value?.held, () => finish.stamp, () => finish.ownDay],
  async (_now, _before, onCleanup) => {
    let isCurrent = true;
    onCleanup(() => {
      isCurrent = false;
    });
    isUndated.value = false;

    if (!active.value || active.value.held || finish.stamp !== "taken") {
      shownDay.value = finish.stamp === "own" ? finish.ownDay : undefined;

      return;
    }

    shownDay.value = undefined;

    try {
      const day = await dayOf(toRaw(active.value.file));

      if (isCurrent) {
        shownDay.value = day;
        isUndated.value = !day;
      }
    } catch {
      // The file cannot be read. Saving says so.
    }
  },
  { flush: "sync", immediate: true },
);

const shownFrame = (border: () => Border, date: () => string | undefined) =>
  computed(() => active.value && frameOf(numberOf(active.value), settings.value, border(), date()));
/** Around the open photo and in its corner. Apart, because the original has no date. */
export const shownBorder = shownFrame(
  () => finish.border,
  () => undefined,
);
export const shownDate = shownFrame(
  () => "none",
  () => shownDay.value,
);
