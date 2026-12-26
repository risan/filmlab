import { computed, reactive, ref, shallowRef, toRaw, watch } from "vue";
import { WHOLE, type Crop } from "./engine/crop";
import { DEFAULTS, fromFirstVersion, sanitizeSettings, type Settings } from "./engine/settings";
import { FILM_IDS, PAPER_IDS } from "./engine/stocks";
import { filmCard } from "./films";
import type { LinkedLook } from "./look-link";
import { decodeThumbnail, isPhoto, type Thumbnail } from "./io/decode";
import {
  MAX_PRESETS,
  mergePresets,
  parsePresets,
  PRESET_FILE_LIMIT,
  serializePresets,
  type Preset,
} from "./presets";
import { countClick } from "./visits";

/** The crop of a photo, with the shape that it keeps. Undo and other photos must not mix those up. */
export interface ShapedCrop extends Crop {
  /** Which one of the shapes in crop-tool.ts. Missing when it is free. */
  shape?: string;
  /** The shape stands upright instead of lying on its side. */
  tall?: boolean;
}

const CROP_KEYS = [...Object.keys(WHOLE), "shape", "tall"] as (keyof ShapedCrop)[];

export interface PhotoItem {
  id: string;
  file: File;
  seed: number;
  /** Photos stand in the order in which they were added, also after a reload. */
  order: number;
  sample: boolean;
  thumbnail?: Thumbnail;
  failed: boolean;
  /** The page stopped while it opened this photo, so it only opens again when somebody asks for it. */
  held?: boolean;
  /** Settings of its own. Photos without them follow the shared look. */
  own?: Settings;
  /** Missing for the whole photo. Not part of the look, because every photo needs another one. */
  crop?: ShapedCrop;
}

/**
 * Each version of the settings has its own place. An older version of this site can still be open in another tab, and
 * would write everything back without the settings that it does not know.
 */
const LOOK_KEY = "filmlab.look4";
const THIRD_LOOK_KEY = "filmlab.look3";
const SECOND_LOOK_KEY = "filmlab.look2";
const FIRST_LOOK_KEY = "filmlab.look";
const PRESETS_KEY = "filmlab.presets4";
const THIRD_PRESETS_KEY = "filmlab.presets3";
const OLD_PRESETS_KEY = "filmlab.presets";
const PANEL_KEY = "filmlab.panel";
const ROLL_KEY = "filmlab.roll";
const FAVOURITES_KEY = "filmlab.favourites";
const OPEN_KEY = "filmlab.open";
const KEEPER_KEY = "filmlab.keeper";
const HISTORY_LIMIT = 100;

export function readStorage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    // Storage is blocked in some private windows. The app works without it.
    return null;
  }
}

/** Returns false when the browser refuses to store more. */
export function writeStorage(key: string, value: string): boolean {
  try {
    localStorage.setItem(key, value);

    return true;
  } catch {
    return false;
  }
}

function savedLook(): Settings {
  const read = (text: string | null) =>
    sanitizeSettings(JSON.parse(text ?? "null"), FILM_IDS, PAPER_IDS);
  const saved =
    readStorage(LOOK_KEY) ?? readStorage(THIRD_LOOK_KEY) ?? readStorage(SECOND_LOOK_KEY);

  try {
    return saved ? read(saved) : fromFirstVersion(read(readStorage(FIRST_LOOK_KEY)));
  } catch {
    return { ...DEFAULTS };
  }
}

function savedPresets(): Preset[] {
  const saved =
    readStorage(PRESETS_KEY) ?? readStorage(THIRD_PRESETS_KEY) ?? readStorage(OLD_PRESETS_KEY);

  try {
    return saved ? parsePresets(saved) : [];
  } catch {
    return [];
  }
}

function savedFavourites(): string[] {
  try {
    const saved: unknown = JSON.parse(readStorage(FAVOURITES_KEY) ?? "[]");

    return Array.isArray(saved) ? [...new Set(saved)].filter((id) => FILM_IDS.has(id)) : [];
  } catch {
    return [];
  }
}

export const photos = ref<PhotoItem[]>([]);
export const activeId = ref<string>();
export const shared = reactive<Settings>(savedLook());
export const presets = shallowRef<Preset[]>(savedPresets());
/** Films to find again quickly, in the order in which they were chosen. */
export const favourites = shallowRef(savedFavourites());
/** Something that the user can do about a message. */
interface MessageAction {
  label: string;
  run: () => void;
}

export const message = ref("");
export const messageAction = shallowRef<MessageAction>();
/** Removed photos that the message on screen can still bring back. */
export const restorable = shallowRef<PhotoItem[]>([]);
/** Whether the panel with the controls is open. */
export const panelOpen = ref(readStorage(PANEL_KEY) !== "closed");
/** Whether the film roll with all photos is shown. */
export const rollOpen = ref(readStorage(ROLL_KEY) !== "closed");
/** True while a slider is being dragged. */
export const dragging = ref(false);

export const active = computed(() => photos.value.find((photo) => photo.id === activeId.value));
/** The settings that the controls change right now. */
export const settings = computed<Settings>(() => active.value?.own ?? shared);

export function settingsOf(photo: PhotoItem): Settings {
  return photo.own ?? shared;
}

let messageTimer: ReturnType<typeof setTimeout> | undefined;

export function notify(text: string, action?: MessageAction): void {
  clearTimeout(messageTimer);
  message.value = text;
  messageAction.value = action;
  forgetRemoved();
  messageTimer = setTimeout(clearMessage, 6000);
}

export function clearMessage(): void {
  message.value = "";
  messageAction.value = undefined;
  forgetRemoved();
}

/** A new empty list would count as a change, and what watches it can show a message again. */
function forgetRemoved(): void {
  if (restorable.value.length > 0) {
    restorable.value = [];
  }
}

/** How things were before a change. Without a photo, it is about the shared look. */
interface Step {
  photoId?: string;
  /** Only in steps that changed the crop, and nothing else. */
  crop?: ShapedCrop;
  /** Missing when the photo had no look of its own. */
  settings?: Settings;
  /** Only in steps that changed the looks of several photos at once, and nothing else. */
  looks?: { photoId: string; settings?: Settings }[];
}

const ownLook = (photo: PhotoItem): Settings | undefined => photo.own && { ...toRaw(photo.own) };

const past = ref<Step[]>([]);
/** What was undone, for redo. Any new change makes it meaningless. */
const future = ref<Step[]>([]);
export const canUndo = computed(() => past.value.length > 0);
export const canRedo = computed(() => future.value.length > 0);
/** The gesture that is going on, and what it changes. */
let openChange: string | undefined;

/** Says whether a change starts a new step. One gesture can go on after another photo was opened. */
function startsStep(gesture: string | undefined, target: string): boolean {
  const wanted = gesture && `${gesture}/${target}`;
  const isNew = !wanted || wanted !== openChange;
  openChange = wanted;

  return isNew;
}

function remember(step: Step): void {
  future.value = [];
  past.value.push(step);

  if (past.value.length > HISTORY_LIMIT) {
    past.value.shift();
  }
}

/** Changes the look. Changes with the same `gesture` count as one step for undo. Returns false when nothing changes. */
export function change(values: Partial<Settings>, gesture?: string): boolean {
  const current = settings.value;

  if ((Object.keys(values) as (keyof Settings)[]).every((key) => values[key] === current[key])) {
    return false;
  }

  const photoId = active.value?.own ? active.value.id : undefined;

  if (startsStep(gesture, photoId ?? "shared")) {
    remember({ photoId, settings: { ...toRaw(current) } });
  }

  Object.assign(current, values);

  return true;
}

/** The same crop, calculated in another way, can differ by far less than a pixel. */
const isSame = (a: unknown, b: unknown) =>
  typeof a === "number" && typeof b === "number" ? Math.abs(a - b) < 1e-9 : a === b;

/** Changes the crop of the open photo. A `gesture` works like in change(). */
export function setCrop(crop: ShapedCrop, gesture?: string): void {
  const photo = active.value;
  const current: ShapedCrop = photo?.crop ?? WHOLE;

  if (!photo || CROP_KEYS.every((key) => isSame(crop[key], current[key]))) {
    return;
  }

  if (startsStep(gesture, photo.id)) {
    remember({ photoId: photo.id, crop: { ...toRaw(current) } });
  }

  photo.crop = crop;
}

export function endGesture(): void {
  dragging.value = false;
  openChange = undefined;
}

// Whoever still drags something meant the photo before.
watch(activeId, endGesture, { flush: "sync" });
watch(active, (photo) => {
  if (photo && !photo.sample && isKeeper()) {
    writeStorage(OPEN_KEY, photo.id);
  }
});

/** Takes the last step of one list back, and puts the way back to now on the other list. */
function travel(from: Step[], to: Step[]): void {
  const step = from.pop();
  endGesture();

  if (!step) {
    return;
  }

  if (step.looks) {
    const byId = new Map(photos.value.map((photo) => [photo.id, photo]));
    const changed = step.looks.map(({ photoId, settings: own }) => ({
      photo: byId.get(photoId)!,
      own,
    }));
    to.push({
      looks: changed.map(({ photo }) => ({ photoId: photo.id, settings: ownLook(photo) })),
    });

    for (const { photo, own } of changed) {
      photo.own = own;
    }

    if (!changed.some(({ photo }) => photo.id === activeId.value)) {
      activeId.value = changed[0]!.photo.id;
    }

    return;
  }

  if (!step.photoId) {
    to.push({ settings: { ...toRaw(shared) } });
    Object.assign(shared, step.settings);

    return;
  }

  const photo = photos.value.find((item) => item.id === step.photoId);

  if (photo) {
    if (step.crop) {
      to.push({ photoId: photo.id, crop: { ...toRaw(photo.crop ?? WHOLE) } });
      photo.crop = step.crop;
    } else {
      to.push({ photoId: photo.id, settings: ownLook(photo) });
      photo.own = step.settings;
    }

    // Shows what was changed.
    activeId.value = photo.id;
  }
}

export function undo(): void {
  travel(past.value, future.value);
}

export function redo(): void {
  travel(future.value, past.value);
}

export function setOwnLook(own: boolean): void {
  const photo = active.value;

  if (!photo || own === (photo.own !== undefined)) {
    return;
  }

  endGesture();
  remember({ photoId: photo.id, settings: ownLook(photo) });
  photo.own = own ? { ...toRaw(shared) } : undefined;
}

/**
 * Gives other photos the look of the open one, as one step for undo. When that photo follows the shared look, they
 * follow it too.
 */
export function copyLook(ids: ReadonlySet<string>): void {
  const source = active.value;

  if (!source) {
    return;
  }

  const look = JSON.stringify(source.own);
  const targets = photos.value.filter(
    (photo) => ids.has(photo.id) && JSON.stringify(photo.own) !== look,
  );

  if (targets.length === 0) {
    notify(
      ids.size === 1 ? "That photo has this look already." : "Those photos have this look already.",
    );

    return;
  }

  endGesture();
  remember({ looks: targets.map((photo) => ({ photoId: photo.id, settings: ownLook(photo) })) });

  for (const photo of targets) {
    photo.own = ownLook(source);
  }

  notify(
    targets.length === 1
      ? "Copied this look to 1 photo."
      : `Copied this look to ${targets.length} photos.`,
  );
}

watch(panelOpen, (open) => writeStorage(PANEL_KEY, open ? "open" : "closed"));
watch(rollOpen, (open) => writeStorage(ROLL_KEY, open ? "open" : "closed"));
watch(shared, () => {
  if (isKeeper()) {
    writeStorage(LOOK_KEY, JSON.stringify(shared));
  }
});

const thisTab = crypto.randomUUID();
/** False once a newer tab keeps the photos. This one goes on as it is, but nothing of it is kept. */
export const keepsPhotos = ref(true);

/** The tab that was opened last keeps the photos and the look for the next visit. */
export function becomeKeeper(): void {
  writeStorage(KEEPER_KEY, thisTab);
}

/** Asks the storage, because the message about another tab can come late. */
export function isKeeper(): boolean {
  const keeper = readStorage(KEEPER_KEY);
  keepsPhotos.value = keeper === null || keeper === thisTab;

  return keepsPhotos.value;
}

/** Another tab changed the presets or the favourites. Writing an older list would throw its changes away. */
export function followStorage(event: Pick<StorageEvent, "key">): void {
  if (event.key === KEEPER_KEY) {
    isKeeper();
  }

  // Without a key, everything was removed.
  if (event.key === PRESETS_KEY || event.key === null) {
    presets.value = savedPresets();
  }

  if (event.key === FAVOURITES_KEY || event.key === null) {
    favourites.value = savedFavourites();
  }
}

/** False once the browser refused to store the favourites. Then only this page knows them. */
let areFavouritesStored = true;

export function toggleFavourite(film: string): void {
  const isAdded = !favourites.value.includes(film);
  // Another tab can have changed the list just now, before this one heard of it.
  const latest = areFavouritesStored ? savedFavourites() : favourites.value;
  const others = latest.filter((id) => id !== film);
  favourites.value = isAdded ? [...others, film] : others;
  areFavouritesStored = writeStorage(FAVOURITES_KEY, JSON.stringify(favourites.value));

  if (!areFavouritesStored) {
    notify("Your browser did not store your favourites. They are gone when you close this page.");
  }
}

/** Changes the list, and says so only when it was really stored. */
export function setPresets(list: Preset[], done = ""): boolean {
  // A longer list could be stored, but not read again.
  if (list.length > MAX_PRESETS) {
    notify(`There is room for ${MAX_PRESETS} presets. Delete some first.`);

    return false;
  }

  presets.value = list;

  if (!writeStorage(PRESETS_KEY, serializePresets(list))) {
    notify("Your browser did not store the presets. Export them to a file to keep them.");

    return false;
  }

  if (done) {
    notify(done);
  }

  return true;
}

export function deletePreset(preset: Preset): void {
  const index = presets.value.indexOf(preset);

  if (!setPresets(presets.value.filter((other) => other !== preset))) {
    return;
  }

  notify(`Deleted “${preset.name}”.`, {
    label: "Undo delete",
    run: () => {
      // A newer preset with the same name stays.
      if (!presets.value.some(({ name }) => name === preset.name)) {
        setPresets(presets.value.toSpliced(index, 0, preset));
      }
    },
  });
}

export function savePreset(name: string): void {
  const replaces = presets.value.some((preset) => preset.name === name);
  setPresets(
    mergePresets(presets.value, [{ name, settings: { ...toRaw(settings.value) } }]),
    replaces ? `Updated “${name}”.` : `Saved “${name}”.`,
  );
}

/** Takes over the look of a link, for everything that the controls change right now. */
export function openLook(look: LinkedLook | "unreadable"): void {
  if (look === "unreadable") {
    notify("Film Lab cannot read the look in this link. It may be damaged, or not complete.");

    return;
  }

  const isNew = change({ ...look.settings });
  const step = past.value.at(-1)!;
  notify(
    look.name
      ? `This is the look “${look.name}”.`
      : `This is a look on ${filmCard(look.settings.film).fullName}.`,
    isNew
      ? {
          label: "Back to mine",
          run() {
            // Together with what was changed since then. Redo brings all of it back.
            while (past.value.includes(step)) {
              undo();
            }
          },
        }
      : undefined,
  );
}

export async function importPresets(file: File): Promise<void> {
  if (file.size > PRESET_FILE_LIMIT) {
    notify("This file is too large to be a preset file.");

    return;
  }

  try {
    const added = parsePresets(await file.text());

    if (added.length === 0) {
      notify("This file has no presets in it.");

      return;
    }

    setPresets(
      mergePresets(presets.value, added),
      added.length === 1 ? "Imported 1 preset." : `Imported ${added.length} presets.`,
    );
  } catch {
    notify("This is not a preset file. Choose a .json file that was exported here.");
  }
}

/** Opens the photo before or after the current one. */
export function showNext(step: 1 | -1): void {
  const index = photos.value.findIndex((photo) => photo.id === activeId.value);
  activeId.value = (photos.value[index + step] ?? photos.value[index])?.id;
}

let thumbnailQueue = Promise.resolve();
let nextSeed = 1;
let lastOrder = 0;

function createItem(file: File, sample: boolean): PhotoItem {
  // The time, so new photos come after those of an earlier visit. Those that are added together still differ.
  lastOrder = Math.max(lastOrder + 1, Date.now());

  return {
    id: crypto.randomUUID(),
    file,
    seed: nextSeed++,
    order: lastOrder,
    sample,
    failed: false,
  };
}

/** Thumbnails are made one after the other, so a large batch does not fill the memory. */
function queueThumbnail(id: string): void {
  thumbnailQueue = thumbnailQueue.then(async () => {
    const find = () => photos.value.find((item) => item.id === id);
    const { file, thumbnail: made, held } = find() ?? {};

    if (!file || made || held) {
      return;
    }

    try {
      const thumbnail = await decodeThumbnail(toRaw(file), () => find() !== undefined);
      const photo = find();

      if (photo) {
        photo.thumbnail = thumbnail;
      }
    } catch {
      const photo = find();

      if (photo) {
        photo.failed = true;
      }
    }
  });
}

export function addFiles(files: Iterable<File>, sample = false): void {
  const all = [...files];
  const usable = all.filter(isPhoto);

  if (usable.length < all.length) {
    const skipped = all.length - usable.length;
    notify(
      skipped === 1
        ? `${all.find((file) => !isPhoto(file))!.name} is not a photo.`
        : `${skipped} files are not photos.`,
    );
  }

  if (usable.length === 0) {
    return;
  }

  if (!sample) {
    countClick("Add photos");
    removeSamples();
  }

  const items = usable.map((file) => createItem(file, sample));
  photos.value.push(...items);
  activeId.value = items[0]!.id;

  for (const item of items) {
    queueThumbnail(item.id);
  }
}

function removeSamples(): void {
  removePhotos(new Set(photos.value.filter((item) => item.sample).map(({ id }) => id)));
}

/** Puts photos back in their places, from the last visit or after they were removed. */
export function bringBack(items: PhotoItem[]): void {
  removeSamples();
  photos.value.push(...items);
  photos.value.sort((a, b) => a.order - b.order);
  nextSeed = Math.max(nextSeed, ...items.map((item) => item.seed + 1));
  lastOrder = Math.max(lastOrder, ...items.map((item) => item.order));

  if (!active.value) {
    const last = readStorage(OPEN_KEY);
    activeId.value = (items.find((item) => item.id === last) ?? items[0])?.id;
  }

  for (const item of items) {
    queueThumbnail(item.id);
  }
}

/** Opens a photo that was held back. See opening.ts. */
export function openHeld(photo: PhotoItem): void {
  photo.held = false;
  queueThumbnail(photo.id);
}

/** Removes photos on somebody's wish, with a way back. */
export function discard(items: PhotoItem[]): void {
  const opened = activeId.value;
  const own = items.filter((photo) => !photo.sample).map((photo) => ({ ...toRaw(photo) }));

  removePhotos(new Set(items.map(({ id }) => id)));

  if (own.length > 0) {
    notify(own.length === 1 ? `Removed ${own[0]!.file.name}.` : `Removed ${own.length} photos.`, {
      label: "Bring back",
      run() {
        bringBack(own);

        if (own.some((photo) => photo.id === opened)) {
          activeId.value = opened;
        }
      },
    });
    restorable.value = own;
  }
}

export const removeAllPhotos = (): void => discard(photos.value.filter((photo) => !photo.sample));

/** The steps that are left when photos are gone. */
function withoutPhotos(steps: Step[], ids: ReadonlySet<string>): Step[] {
  return steps
    .map((step) =>
      step.looks?.some(({ photoId }) => ids.has(photoId))
        ? { looks: step.looks.filter(({ photoId }) => !ids.has(photoId)) }
        : step,
    )
    .filter((step) => !(step.photoId && ids.has(step.photoId)) && step.looks?.length !== 0);
}

/** Opens the next photo that stays, when the open one goes. */
function removePhotos(ids: ReadonlySet<string>): void {
  const index = photos.value.findIndex((photo) => photo.id === activeId.value);
  const stays = (photo: PhotoItem) => !ids.has(photo.id);
  const next =
    photos.value.slice(Math.max(0, index)).find(stays) ??
    photos.value.slice(0, Math.max(0, index)).findLast(stays);
  photos.value = photos.value.filter(stays);
  past.value = withoutPhotos(past.value, ids);
  future.value = withoutPhotos(future.value, ids);

  if (activeId.value && ids.has(activeId.value)) {
    activeId.value = next?.id;
  }
}

export const removePhoto = (id: string): void => removePhotos(new Set([id]));

const SAMPLES = ["desert.jpg", "night.jpg", "flowers.jpg"];

export async function addSamples(): Promise<void> {
  try {
    const files = await Promise.all(
      SAMPLES.map(async (name) => {
        const response = await fetch(`/samples/${name}`);

        if (!response.ok) {
          throw new Error(`Sample ${name} is missing`);
        }

        return new File([await response.blob()], name, { type: "image/jpeg" });
      }),
    );

    if (photos.value.length === 0) {
      addFiles(files, true);
    }
  } catch {
    notify("The sample photos could not be loaded. You can still add your own.");
  }
}
