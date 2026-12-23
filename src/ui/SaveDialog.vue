<script setup lang="ts">
import { computed, reactive, ref, shallowRef, toRaw, useTemplateRef } from "vue";
import { filmCard } from "../films";
import { BatchSaver, download, exportName, exportPhoto, type ExportOptions } from "../io/export";
import { active, photos, settingsOf, type PhotoItem } from "../store";
import { engine } from "./engine-host";

const dialog = useTemplateRef<HTMLDialogElement>("dialog");
const options = reactive<ExportOptions>({ format: "jpeg", quality: 92, longSide: 0 });
const scope = ref<"one" | "all">("one");
const progress = ref<{ done: number; total: number }>();
const problems = ref<string[]>([]);
const shareable = shallowRef<File[]>([]);
const result = ref("");
let stopped = false;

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

function open(): void {
  // The photo that was being developed when somebody pressed Stop may still be finishing.
  if (progress.value) {
    dialog.value!.showModal();

    return;
  }

  scope.value =
    photos.value.length > 1 && !photos.value.some((photo) => photo.sample) ? "all" : "one";
  problems.value = [];
  shareable.value = [];
  result.value = "";
  dialog.value!.showModal();
}

function close(): void {
  stopped = true;
  dialog.value!.close();
}

async function save(): Promise<void> {
  const list = [...chosen.value];
  const batch = list.length > 1 ? new BatchSaver() : undefined;
  const share = prefersShare && options.format !== "tiff" && list.length <= SHARE_LIMIT;
  const files: File[] = [];
  let saved = 0;
  stopped = false;
  problems.value = [];
  shareable.value = [];
  result.value = "";

  for (const [index, photo] of list.entries()) {
    if (stopped) {
      break;
    }

    progress.value = { done: index, total: list.length };
    const settings = { ...settingsOf(photo) };
    const name = exportName(toRaw(photo), filmCard(settings.film).name, options.format);

    try {
      const blob = await exportPhoto(
        engine.value!,
        { id: photo.id, file: toRaw(photo.file), seed: photo.seed },
        settings,
        { ...options },
      );

      if (stopped) {
        break;
      }

      saved += 1;

      if (share) {
        files.push(new File([blob], name, { type: blob.type }));
      } else if (batch) {
        await batch.add(name, blob);
      } else {
        download(blob, name);
      }
    } catch (error) {
      console.error(error);
      problems.value.push(photo.file.name);
    }
  }

  progress.value = undefined;

  if (stopped) {
    return;
  }

  if (share && files.length > 0 && navigator.canShare({ files })) {
    shareable.value = files;
    result.value =
      files.length === 1 ? "Your photo is ready." : `${files.length} photos are ready.`;

    return;
  }

  for (const file of files) {
    download(file, file.name);
  }

  batch?.save();
  result.value =
    saved === 0
      ? ""
      : saved === 1
        ? "Saved to your downloads."
        : `Saved ${saved} photos to your downloads as one ZIP file.`;
}

async function share(): Promise<void> {
  try {
    await navigator.share({ files: shareable.value });
  } catch (error) {
    if (!(error instanceof DOMException && error.name === "AbortError")) {
      downloadAll();
    }
  }
}

function downloadAll(): void {
  for (const file of shareable.value) {
    download(file, file.name);
  }
}

defineExpose({ open });
</script>

<template>
  <dialog ref="dialog" aria-labelledby="save-title" @cancel="stopped = true">
    <h2 id="save-title">Save</h2>
    <form @submit.prevent="save">
      <fieldset :disabled="progress !== undefined">
        <div v-if="photos.length > 1" class="segments wide" role="group" aria-label="Which photos">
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
      <p v-if="problems.length > 0" role="alert">
        Could not save {{ problems.join(", ") }}. Try a smaller size, or close other tabs to free
        memory.
      </p>

      <div class="actions">
        <button type="button" class="button" @click="close">
          {{ progress ? "Stop" : "Close" }}
        </button>
        <template v-if="shareable.length > 0">
          <button type="button" class="button" @click="downloadAll">Download</button>
          <button type="button" class="button primary" @click="share">
            Share or save to Photos
          </button>
        </template>
        <button
          v-else
          type="submit"
          class="button primary"
          :disabled="progress !== undefined || chosen.length === 0"
        >
          {{ chosen.length > 1 ? `Save ${chosen.length} photos` : "Save photo" }}
        </button>
      </div>
    </form>
  </dialog>
</template>

<style scoped>
h2 {
  margin-bottom: 16px;
  font-size: 20px;
}

form,
fieldset {
  display: grid;
  gap: 16px;
}

fieldset {
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
}

label {
  display: grid;
  gap: 4px;
}

.wide button {
  flex: 1;
}

.row {
  display: flex;
  justify-content: space-between;
}

input[type="range"] {
  accent-color: var(--ink);
}

progress {
  width: 100%;
  accent-color: var(--ink);
}

.actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
}
</style>
