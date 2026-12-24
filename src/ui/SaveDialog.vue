<script setup lang="ts">
import { computed, reactive, ref, shallowRef, toRaw, useTemplateRef, watch } from "vue";
import { filmCard } from "../films";
import {
  Batch,
  download,
  exportName,
  exportPhoto,
  type ExportOptions,
  type NamedBlob,
} from "../io/export";
import { active, photos, settingsOf, type PhotoItem } from "../store";
import { engine } from "./engine-host";
import AppIcon from "./kit/AppIcon.vue";
import { advice } from "./problems";

/** Finished photos that wait for the user to take them. */
interface Ready {
  share: File[];
  downloads: NamedBlob[];
}

const dialog = useTemplateRef<HTMLDialogElement>("dialog");
const options = reactive<ExportOptions>({
  format: "jpeg",
  quality: 92,
  longSide: 0,
  // On from the start: many people do not know that a photo tells where it was taken.
  removePlace: true,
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
watch([options, scope], forget);

function open(): void {
  // The photo that was being developed when somebody pressed Stop may still be finishing.
  if (!progress.value) {
    scope.value =
      photos.value.length > 1 && !photos.value.some((photo) => photo.sample) ? "all" : "one";
    forget();
  }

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
    forget();
  }
}

async function save(): Promise<void> {
  const choice = { ...options };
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
      name: exportName(source, filmCard(settings.film).name, choice.format),
    };
  });
  const batch = new Batch();
  const run = { stopped: false };
  batchRun = run;
  const files: NamedBlob[] = [];
  forget();

  for (const [index, { source, settings, name }] of jobs.entries()) {
    progress.value = { done: index, total: jobs.length };

    try {
      const blob = await exportPhoto(engine.value!, source, settings, choice, () => !run.stopped);

      if (!run.stopped) {
        files.push({ name: jobs.length > 1 ? await batch.add(name, blob) : name, blob });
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
  }
}

function deliver(files: NamedBlob[], downloads: NamedBlob[], { format }: ExportOptions): void {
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
        <label>
          File type
          <select v-model="options.format" class="field">
            <option value="jpeg">JPEG, works everywhere</option>
            <option value="png">PNG, no compression losses</option>
            <option value="tiff">TIFF 16-bit, for further editing</option>
          </select>
        </label>
        <label>
          Size
          <select v-model.number="options.longSide" class="field">
            <option :value="0">Full size</option>
            <option :value="4096">4096 pixels on the long side</option>
            <option :value="2048">2048 pixels on the long side</option>
            <option :value="1080">1080 pixels on the long side</option>
          </select>
        </label>
        <label v-if="options.format === 'jpeg'">
          <span class="row">JPEG quality <b>{{ options.quality }}</b></span>
          <input v-model.number="options.quality" type="range" min="60" max="100" />
        </label>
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

.row {
  display: flex;
  justify-content: space-between;
  font-variant-numeric: tabular-nums;
}

input {
  accent-color: var(--accent);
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
