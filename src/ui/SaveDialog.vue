<script setup lang="ts">
import { computed, reactive, ref, shallowRef, toRaw, useTemplateRef, watch } from "vue";
import type { Settings } from "../engine/settings";
import { filmCard } from "../films";
import { dayOf, loadFrameFont, makeFrame, type Border } from "../frame";
import {
  Batch,
  download,
  exportName,
  exportPhoto,
  type ExportOptions,
  type NamedBlob,
} from "../io/export";
import { active, photos, settingsOf, type PhotoItem } from "../store";
import { countClick } from "../visits";
import { engine } from "./engine-host";
import FramePreview from "./FramePreview.vue";
import AppIcon from "./kit/AppIcon.vue";
import SelectField, { type Choice } from "./kit/SelectField.vue";
import SliderField from "./kit/SliderField.vue";
import { advice } from "./problems";

/** Finished photos that wait for the user to take them. */
interface Ready {
  share: File[];
  downloads: NamedBlob[];
}

const FILE_TYPES: Choice<ExportOptions["format"]>[] = [
  { value: "jpeg", name: "JPEG", detail: "Works everywhere" },
  { value: "png", name: "PNG", detail: "No compression losses" },
  { value: "tiff", name: "TIFF 16-bit", detail: "For further editing" },
];
const SIZES: Choice<number>[] = [
  { value: 0, name: "Full size", detail: "Every pixel of the photo" },
  { value: 4096, name: "4096 pixels", detail: "On the long side, for prints and large screens" },
  { value: 2048, name: "2048 pixels", detail: "On the long side, for the web" },
  { value: 1080, name: "1080 pixels", detail: "On the long side, for social media" },
];
const BORDERS: Choice<Border>[] = [
  { value: "none", name: "None" },
  { value: "white", name: "White", detail: "Like a photo print" },
  { value: "film", name: "Edge of the film", detail: "With the name of the film" },
];
type Stamp = "none" | "taken" | "own";
const STAMPS: Choice<Stamp>[] = [
  { value: "none", name: "None" },
  { value: "taken", name: "Day of the photo", detail: "As the camera wrote it into the file" },
  { value: "own", name: "Another day", detail: "The same for all photos that you save" },
];
const QUALITIES = { min: 60, max: 100, step: 1 };
const USUAL_QUALITY = 92;

const dialog = useTemplateRef<HTMLDialogElement>("dialog");
const options = reactive<ExportOptions>({
  format: "jpeg",
  quality: USUAL_QUALITY,
  longSide: 0,
  // On from the start: many people do not know that a photo tells where it was taken.
  removePlace: true,
});
const now = new Date();
/** What is added to the picture. */
const finish = reactive({
  border: "none" as Border,
  stamp: "none" as Stamp,
  /** Today, where this person is. */
  ownDay: new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10),
});
const scope = ref<"one" | "all">("one");
const progress = ref<{ done: number; total: number }>();
/** Names of photos that could not be saved, by what the user can do about it. */
const problems = ref(new Map<string, string[]>());
const ready = shallowRef<Ready>();
const result = ref("");
/** Every batch has its own mark, so stopping one can never stop or revive another. */
let batchRun = { stopped: false };

/** On phones a shared picture can go straight into the photo library. */
const prefersShare =
  window.matchMedia("(pointer: coarse)").matches && typeof navigator.canShare === "function";
const SHARE_LIMIT = 10;

const chosen = computed<PhotoItem[]>(() => {
  if (scope.value === "all") {
    return photos.value;
  }

  return active.value ? [active.value] : [];
});

function forget(): void {
  problems.value.clear();
  ready.value = undefined;
  result.value = "";
}

// Finished photos belong to the choices they were made with.
watch([options, finish, scope], forget);

const numberOf = (photo: PhotoItem) => photos.value.indexOf(photo) + 1;
const frameOf = (
  number: number,
  { film, format }: Settings,
  { border }: { border: Border },
  date?: string,
) => {
  const { fullName, group } = filmCard(film);

  return makeFrame({
    border,
    date,
    film: fullName,
    mono: group === "Black and white",
    format,
    number,
  });
};

/** The day that goes on the open photo. */
const shownDay = ref<string>();
/** The day of the photo is wanted, but its file has none. */
const isUndated = ref(false);
const isOpen = ref(false);

watch(
  [isOpen, () => active.value?.id, finish],
  async (_, __, onCleanup) => {
    let isCurrent = true;
    onCleanup(() => {
      isCurrent = false;
    });
    isUndated.value = false;

    if (!isOpen.value || !active.value || finish.stamp !== "taken") {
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
  { flush: "sync" },
);

const shownFrame = computed(
  () =>
    isOpen.value &&
    active.value?.thumbnail &&
    frameOf(numberOf(active.value), settingsOf(active.value), finish, shownDay.value),
);

function open(): void {
  // The photo that was being developed when somebody pressed Stop may still be finishing.
  if (!progress.value) {
    scope.value =
      photos.value.length > 1 && !photos.value.some((photo) => photo.sample) ? "all" : "one";
    forget();
  }

  isOpen.value = true;
  dialog.value!.showModal();
}

/** Must happen in the click itself. The close event comes later, and a photo could be finished in between. */
function stop(): void {
  batchRun.stopped = true;
}

function close(): void {
  stop();
  dialog.value!.close();
}

/** Finished photos are dropped to free their memory. */
function closed(): void {
  if (!dialog.value!.open) {
    isOpen.value = false;
    forget();
  }
}

async function save(): Promise<void> {
  const choice = { ...options };
  const added = { ...finish };
  // Everything is decided now, so nothing that happens during a long batch can change it.
  const jobs = chosen.value.map((photo) => {
    const settings = { ...toRaw(settingsOf(photo)) };
    const source = {
      id: photo.id,
      file: toRaw(photo.file),
      seed: photo.seed,
      crop: toRaw(photo.crop),
    };

    return {
      source,
      settings,
      number: numberOf(photo),
      name: exportName(source, filmCard(settings.film).name, choice.format),
    };
  });
  const batch = new Batch();
  const run = { stopped: false };
  batchRun = run;
  const files: NamedBlob[] = [];
  let undated = 0;
  forget();
  progress.value = { done: 0, total: jobs.length };

  if (added.border === "film") {
    await loadFrameFont();
  }

  for (const [index, { source, settings, number, name }] of jobs.entries()) {
    progress.value = { done: index, total: jobs.length };

    try {
      const day = added.stamp === "taken" ? await dayOf(source.file) : undefined;
      const blob = await exportPhoto(
        engine.value!,
        source,
        settings,
        choice,
        () => !run.stopped,
        frameOf(number, settings, added, added.stamp === "own" ? added.ownDay : day),
      );

      if (!run.stopped) {
        files.push({ name: jobs.length > 1 ? await batch.add(name, blob) : name, blob });
        undated += Number(added.stamp === "taken" && !day);
      }
    } catch (error) {
      if (!run.stopped) {
        console.error(error);
        const reason = advice(error, "Try a smaller size, or close other tabs to free memory.");
        problems.value.set(reason, [...(problems.value.get(reason) ?? []), source.file.name]);
      }
    }

    if (run.stopped) {
      break;
    }
  }

  progress.value = undefined;

  if (run.stopped) {
    forget();
  } else if (files.length > 0) {
    deliver(files, jobs.length > 1 ? batch.finish() : files, choice);

    if (undated > 0) {
      result.value += ` ${describeUndated(undated, files.length)}`;
    }
  }
}

function deliver(files: NamedBlob[], downloads: NamedBlob[], { format }: ExportOptions): void {
  countClick("Save photo");
  const share =
    prefersShare && format !== "tiff" && files.length <= SHARE_LIMIT
      ? files.map(({ name, blob }) => new File([blob], name, { type: blob.type }))
      : [];
  const count = files.length === 1 ? "Your photo is" : `Your ${files.length} photos are`;

  if (share.length > 0 && navigator.canShare({ files: share })) {
    ready.value = { share, downloads };
    result.value = `${count} ready.`;
  } else if (downloads.length > 1) {
    // Browsers block a page that starts several downloads by itself.
    ready.value = { share: [], downloads };
    result.value = `${count} ready in ${downloads.length} ZIP files. Download each of them.`;
  } else {
    download(downloads[0]!);
    result.value = describeDownload(files.length, downloads[0]!);
  }
}

function describeDownload(count: number, { name }: NamedBlob): string {
  const what = count === 1 ? "Saved" : `Saved ${count} photos`;

  return `${what} to your downloads${name.endsWith(".zip") ? " as one ZIP file" : ""}.`;
}

/** The own day is one choice away. */
function describeUndated(count: number, all: number): string {
  if (all === 1) {
    return "It has no date on it, because Film Lab found none in its file.";
  }

  return count === 1
    ? "One has no date on it, because Film Lab found none in its file."
    : `${count} have no date on them, because Film Lab found none in their files.`;
}

async function share(): Promise<void> {
  try {
    await navigator.share({ files: ready.value!.share });
  } catch (error) {
    if (!(error instanceof DOMException && error.name === "AbortError")) {
      result.value = "Sharing did not work. Use the download button instead.";
    }
  }
}

defineExpose({ open });
</script>

<template>
  <dialog ref="dialog" aria-labelledby="save-title" @cancel="stop" @close="closed">
    <h2 id="save-title">Save</h2>
    <form @submit.prevent="save">
      <fieldset :disabled="progress !== undefined">
        <div v-if="photos.length > 1" class="segments" role="group" aria-label="Which photos">
          <button type="button" :aria-pressed="scope === 'one'" @click="scope = 'one'">
            This photo
          </button>
          <button type="button" :aria-pressed="scope === 'all'" @click="scope = 'all'">
            All {{ photos.length }} photos
          </button>
        </div>
        <FramePreview v-if="shownFrame && active" :photo="active" :frame="shownFrame" />
        <div class="pair">
          <SelectField v-model="finish.border" label="Border" :choices="BORDERS" />
          <SelectField v-model="finish.stamp" label="Date in the corner" :choices="STAMPS" />
        </div>
        <label v-if="finish.stamp === 'own'">
          Day
          <input
            v-model="finish.ownDay"
            class="field"
            type="date"
            required
            min="1900-01-01"
            max="2099-12-31"
          />
        </label>
        <p v-if="isUndated" class="hint">
          Film Lab found no date in the file of the open photo. You can choose another day.
        </p>
        <div class="pair">
          <SelectField v-model="options.format" label="File type" :choices="FILE_TYPES" />
          <SelectField v-model="options.longSide" label="Size" :choices="SIZES" />
        </div>
        <SliderField
          v-if="options.format === 'jpeg'"
          label="JPEG quality"
          :value="options.quality"
          :range="QUALITIES"
          :neutral="USUAL_QUALITY"
          @drag="options.quality = $event"
          @set="options.quality = $event"
        />
        <label v-if="options.format === 'jpeg'" class="check">
          <input v-model="options.removePlace" type="checkbox" />
          Remove the GPS location where the photo was taken
        </label>
      </fieldset>

      <div v-if="progress" class="progress" role="status">
        <progress :value="progress.done" :max="progress.total"></progress>
        <p>
          {{
            progress.total === 1
              ? "Developing your photo…"
              : `Developing photo ${progress.done + 1} of ${progress.total}…`
          }}
        </p>
      </div>
      <p v-if="result" role="status">{{ result }}</p>
      <div v-if="problems.size > 0" role="alert">
        <p v-for="[reason, names] in problems" :key="reason">
          Could not save {{ names.join(", ") }}. {{ reason }}
        </p>
      </div>

      <div class="actions">
        <button type="button" class="button" @click="close">
          {{ progress ? "Stop" : "Close" }}
        </button>
        <template v-if="ready">
          <button
            v-for="(file, index) in ready.downloads"
            :key="file.name"
            type="button"
            class="button"
            @click="download(file)"
          >
            <AppIcon name="save" />
            {{ ready.downloads.length === 1 ? "Download" : `Download part ${index + 1}` }}
          </button>
          <button v-if="ready.share.length > 0" type="button" class="button primary" @click="share">
            <AppIcon name="exportFile" />Share or save to Photos
          </button>
        </template>
        <button
          v-else
          type="submit"
          class="button primary"
          :disabled="progress !== undefined || chosen.length === 0"
        >
          <AppIcon name="save" />
          {{ chosen.length > 1 ? `Save ${chosen.length} photos` : "Save photo" }}
        </button>
      </div>
    </form>
  </dialog>
</template>

<style scoped>
form,
fieldset {
  display: grid;
  gap: var(--space-4);
}

form {
  margin-top: var(--space-4);
}

fieldset {
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
}

label {
  display: grid;
  gap: var(--space-1);
}

input {
  accent-color: var(--accent);
}

.pair {
  display: grid;
  gap: var(--space-4) var(--space-3);
  grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
}

.check {
  grid-template-columns: auto 1fr;
  gap: var(--space-3);
  align-items: center;
  min-height: var(--control);
}

.check input {
  width: var(--space-5);
  height: var(--space-5);
  margin: 0;
}

progress {
  width: 100%;
  accent-color: var(--accent);
}

.actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: var(--space-2);
}
</style>
