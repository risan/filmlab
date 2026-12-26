import { computed, reactive, ref, toRaw, watch } from "vue";
import type { Settings } from "./engine/settings";
import { filmCard } from "./films";
import { dayOf, makeFrame, type Border, type DateLook, type DateOrder } from "./frame";
import { isDay } from "./io/exif";
import type { Frame } from "./io/export";
import { active, isKeeper, readStorage, settings, writeStorage } from "./store";
import type { Choice } from "./ui/kit/SelectField.vue";

export const BORDERS: Choice<Border>[] = [
  { value: "none", name: "None" },
  { value: "white", name: "White", detail: "Like a photo print" },
  { value: "wide", name: "Wide white", detail: "Like an older photo print" },
  {
    value: "instant",
    name: "Polaroid",
    detail: "Wide at the bottom. Crop to 1:1 for the real shape",
  },
  { value: "instax", name: "Instax Mini", detail: "Crop to 3:4, upright, for the real shape" },
];
type Stamp = "none" | "taken" | "own";
export const STAMPS: Choice<Stamp>[] = [
  { value: "none", name: "None" },
  { value: "taken", name: "Day of the photo", detail: "As the camera wrote it into the file" },
  { value: "own", name: "Another day", detail: "The same for all photos that you save" },
];

export const DATE_LOOKS: Choice<DateLook>[] = [
  { value: "digits", name: "Digital", detail: "Bars of light, as in most cameras" },
  { value: "dots", name: "Dots", detail: "Points of light" },
  { value: "border", name: "On the border", detail: "Month and year in small letters" },
];
export const DATE_ORDERS: Choice<DateOrder>[] = [
  { value: "ymd", name: "Year first", detail: "'98 12 24" },
  { value: "mdy", name: "Month first", detail: "12 24 '98" },
  { value: "dmy", name: "Day first", detail: "24 12 '98" },
];

export const FIRST_DAY = "1900-01-01";
export const LAST_DAY = "2099-12-31";

interface Finish {
  border: Border;
  stamp: Stamp;
  ownDay: string;
  look: DateLook;
  order: DateOrder;
}

const KEY = "filmlab.finish";

function savedFinish(): Finish {
  const now = new Date();
  /** Today, where this person is. */
  const today = new Date(now.getTime() - now.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 10);

  let saved: Partial<Finish> = {};

  try {
    saved = { ...JSON.parse(readStorage(KEY) ?? "{}") };
  } catch {
    // Damaged. It starts again.
  }

  /** What was stored, unless it is no choice any more. */
  const known = <Value>(choices: Choice<Value>[], value: unknown) =>
    (choices.find((choice) => choice.value === value) ?? choices[0]!).value;
  const stamp = known(STAMPS, saved.stamp);
  const day = String(saved.ownDay);
  const isKept = stamp === "own" && isDay(day) && day >= FIRST_DAY && day <= LAST_DAY;

  return {
    border: known(BORDERS, saved.border),
    stamp,
    ownDay: isKept ? day : today,
    look: known(DATE_LOOKS, saved.look),
    order: known(DATE_ORDERS, saved.order),
  };
}

/** What is added to all pictures when they are saved. */
export const finish = reactive(savedFinish());
watch(finish, () => {
  if (isKeeper()) {
    writeStorage(KEY, JSON.stringify(finish));
  }
});

/** A date cannot be on a border that is not there. */
export const dateLook = ({ border, look }: Finish): DateLook =>
  border === "none" && look === "border" ? "digits" : look;

export const frameOf = (
  { film }: Pick<Settings, "film">,
  added: Finish,
  date?: string,
  onlyDate = false,
): Frame | undefined =>
  makeFrame({
    border: added.border,
    date,
    look: dateLook(added),
    order: added.order,
    mono: filmCard(film).group === "Black and white",
    onlyDate,
  });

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

/** Around the open photo, and the date on it. Apart, because the original has no date. */
export const shownBorder = computed(() => active.value && frameOf(settings.value, finish));
export const shownDate = computed(
  () => active.value && frameOf(settings.value, finish, shownDay.value, true),
);
