import { computed, reactive, ref, shallowRef, toRaw, watch } from "vue";
import { DEFAULTS, sanitizeSettings, type Settings } from "./engine/settings";
import { FILM_IDS, PAPER_IDS } from "./engine/stocks";
import { decodeThumbnail, isPhoto } from "./io/decode";
import { mergePresets, parsePresets, serializePresets, type Preset } from "./presets";

export interface PhotoItem {
  id: string;
  file: File;
  seed: number;
  sample: boolean;
  thumbnail?: ImageBitmap;
  failed: boolean;
  /** Settings of its own. Photos without them follow the shared look. */
  own?: Settings;
}

const LOOK_KEY = "filmsim.look";
const PRESETS_KEY = "filmsim.presets";
const HISTORY_LIMIT = 100;

function readStorage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    // Storage is blocked in some private windows. The app works without it.
    return null;
  }
}

/** Returns false when the browser refuses to store more. */
function writeStorage(key: string, value: string): boolean {
  try {
    localStorage.setItem(key, value);

    return true;
  } catch {
    return false;
  }
}

function savedLook(): Settings {
  try {
    return sanitizeSettings(JSON.parse(readStorage(LOOK_KEY) ?? "null"), FILM_IDS, PAPER_IDS);
  } catch {
    return { ...DEFAULTS };
  }
}

function savedPresets(): Preset[] {
  try {
    return parsePresets(readStorage(PRESETS_KEY) ?? "[]");
  } catch {
    return [];
  }
}

export const photos = ref<PhotoItem[]>([]);
export const activeId = ref<string>();
export const shared = reactive<Settings>(savedLook());
export const presets = shallowRef<Preset[]>(savedPresets());
export const message = ref("");
/** True while a slider is being dragged. */
export const dragging = ref(false);

export const active = computed(() => photos.value.find((photo) => photo.id === activeId.value));
/** The settings that the controls change right now. */
export const settings = computed<Settings>(() => active.value?.own ?? shared);

export function settingsOf(photo: PhotoItem): Settings {
  return photo.own ?? shared;
}

let messageTimer: ReturnType<typeof setTimeout> | undefined;

export function notify(text: string): void {
  clearTimeout(messageTimer);
  message.value = text;
  messageTimer = setTimeout(() => {
    message.value = "";
  }, 6000);
}

// Undo: each entry is the look before a change, together with the photo it belonged to.
interface Snapshot {
  photoId?: string;
  settings: Settings;
}

const past = ref<Snapshot[]>([]);
export const canUndo = computed(() => past.value.length > 0);
let openChange: string | undefined;

/** Changes the look. Changes with the same `gesture` count as one step for undo. */
export function change(values: Partial<Settings>, gesture?: string): void {
  if (!gesture || gesture !== openChange) {
    past.value.push({
      photoId: active.value?.own ? active.value.id : undefined,
      settings: { ...toRaw(settings.value) },
    });

    if (past.value.length > HISTORY_LIMIT) {
      past.value.shift();
    }
  }

  openChange = gesture;
  Object.assign(settings.value, values);
}

export function endGesture(): void {
  openChange = undefined;
}

export function undo(): void {
  const last = past.value.pop();

  if (!last) {
    return;
  }

  const owner = last.photoId && photos.value.find((photo) => photo.id === last.photoId);

  if (owner) {
    owner.own = { ...last.settings };
  } else if (!last.photoId) {
    Object.assign(shared, last.settings);
  }
}

export function setOwnLook(own: boolean): void {
  const photo = active.value;

  if (photo) {
    photo.own = own ? { ...toRaw(shared) } : undefined;
  }
}

watch(shared, () => writeStorage(LOOK_KEY, JSON.stringify(shared)));

export function setPresets(list: Preset[]): void {
  presets.value = list;

  if (!writeStorage(PRESETS_KEY, serializePresets(list))) {
    notify("Your browser did not store the presets. Export them to a file to keep them.");
  }
}

export function savePreset(name: string): void {
  setPresets(mergePresets(presets.value, [{ name, settings: { ...toRaw(settings.value) } }]));
}

export async function importPresets(file: File): Promise<void> {
  try {
    const added = parsePresets(await file.text());

    if (added.length === 0) {
      notify("This file has no presets in it.");

      return;
    }

    setPresets(mergePresets(presets.value, added));
    notify(added.length === 1 ? "Imported 1 preset." : `Imported ${added.length} presets.`);
  } catch {
    notify("This is not a preset file. Choose a .json file that was exported here.");
  }
}

let thumbnailQueue = Promise.resolve();
let nextSeed = 1;

function createItem(file: File, sample: boolean): PhotoItem {
  return { id: crypto.randomUUID(), file, seed: nextSeed++, sample, failed: false };
}

/** Thumbnails are made one after the other, so a large batch does not fill the memory. */
function queueThumbnail(id: string): void {
  thumbnailQueue = thumbnailQueue.then(async () => {
    const find = () => photos.value.find((item) => item.id === id);
    const file = find()?.file;

    if (!file) {
      return;
    }

    try {
      const thumbnail = await decodeThumbnail(toRaw(file));
      const photo = find();

      if (photo) {
        photo.thumbnail = thumbnail;
      } else {
        thumbnail.close();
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
    for (const photo of photos.value.filter((item) => item.sample)) {
      removePhoto(photo.id);
    }
  }

  const items = usable.map((file) => createItem(file, sample));
  photos.value.push(...items);
  activeId.value = items[0]!.id;

  for (const item of items) {
    queueThumbnail(item.id);
  }
}

export function removePhoto(id: string): void {
  const index = photos.value.findIndex((photo) => photo.id === id);

  if (index < 0) {
    return;
  }

  const [removed] = photos.value.splice(index, 1);
  removed?.thumbnail?.close();

  if (activeId.value === id) {
    activeId.value = (photos.value[index] ?? photos.value[index - 1])?.id;
  }
}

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
