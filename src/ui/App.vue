<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, useTemplateRef } from "vue";
import { BASIC, shownControls } from "../controls";
import { DEFAULTS } from "../engine/settings";
import { filmCard } from "../films";
import { ACCEPT } from "../io/decode";
import {
  active,
  addFiles,
  addSamples,
  canUndo,
  change,
  message,
  photos,
  setOwnLook,
  settings,
  undo,
} from "../store";
import AboutDialog from "./AboutDialog.vue";
import FilmPicker from "./FilmPicker.vue";
import PhotoRoll from "./PhotoRoll.vue";
import PhotoViewer from "./PhotoViewer.vue";
import PresetPanel from "./PresetPanel.vue";
import ProPanel from "./ProPanel.vue";
import SaveDialog from "./SaveDialog.vue";
import SliderRow from "./SliderRow.vue";

const TABS = [
  { id: "look", label: "Look" },
  { id: "pro", label: "Pro" },
  { id: "presets", label: "Presets" },
] as const;

const tab = ref<(typeof TABS)[number]["id"]>("look");
const picker = useTemplateRef<HTMLInputElement>("picker");
const saveDialog = useTemplateRef("saveDialog");
const aboutDialog = useTemplateRef("aboutDialog");
const dropping = ref(false);
const onlySamples = computed(
  () => photos.value.length > 0 && photos.value.every((photo) => photo.sample),
);

function pick(event: Event): void {
  const input = event.target as HTMLInputElement;
  addFiles(input.files ?? []);
  input.value = "";
}

const hasFiles = (event: DragEvent) => event.dataTransfer?.types.includes("Files") ?? false;

function dragOver(event: DragEvent): void {
  if (hasFiles(event)) {
    event.preventDefault();
    dropping.value = !isBlocked();
  }
}

function dragLeave(event: DragEvent): void {
  if (!event.relatedTarget) {
    dropping.value = false;
  }
}

/** While a window like Save is open, nothing may change behind it. */
const isBlocked = () => document.querySelector("dialog[open]") !== null;

function drop(event: DragEvent): void {
  dropping.value = false;

  if (hasFiles(event)) {
    // Also when blocked: otherwise the browser leaves this page and opens the file.
    event.preventDefault();

    if (!isBlocked()) {
      addFiles(event.dataTransfer!.files);
    }
  }
}

function paste(event: ClipboardEvent): void {
  if (event.clipboardData?.files.length && !isBlocked()) {
    addFiles(event.clipboardData.files);
  }
}

function shortcut(event: KeyboardEvent): void {
  const typing = event.target instanceof HTMLInputElement && event.target.type !== "range";

  if (
    (event.ctrlKey || event.metaKey) &&
    !event.shiftKey &&
    event.key.toLowerCase() === "z" &&
    !typing &&
    !isBlocked()
  ) {
    event.preventDefault();
    undo();
  }
}

onMounted(() => {
  window.addEventListener("dragover", dragOver);
  window.addEventListener("dragleave", dragLeave);
  window.addEventListener("drop", drop);
  window.addEventListener("paste", paste);
  window.addEventListener("keydown", shortcut);
  void addSamples();
});

onBeforeUnmount(() => {
  window.removeEventListener("dragover", dragOver);
  window.removeEventListener("dragleave", dragLeave);
  window.removeEventListener("drop", drop);
  window.removeEventListener("paste", paste);
  window.removeEventListener("keydown", shortcut);
});
</script>

<template>
  <div class="app" :style="{ '--film': filmCard(settings.film).color }">
    <header>
      <h1>Film Lab</h1>
      <button type="button" class="about" @click="aboutDialog!.open()">About</button>
      <span class="space"></span>
      <button type="button" class="button undo" :disabled="!canUndo" @click="undo">Undo</button>
      <button
        type="button"
        class="button"
        :class="{ primary: onlySamples || photos.length === 0 }"
        aria-label="Add photos"
        @click="picker!.click()"
      >
        <span>Add<span class="wide-only"> photos</span></span>
      </button>
      <button
        type="button"
        class="button"
        :class="{ primary: !onlySamples && photos.length > 0 }"
        :disabled="!active"
        @click="saveDialog!.open()"
      >
        Save
      </button>
      <input
        ref="picker"
        type="file"
        multiple
        hidden
        :accept="ACCEPT"
        data-testid="photo-files"
        @change="pick"
      />
    </header>

    <main>
      <PhotoViewer />
      <p v-if="onlySamples" class="sample">Sample photos. Yours will never leave your device.</p>
      <PhotoRoll v-if="photos.length > 0" />
    </main>

    <aside aria-label="Controls">
      <div class="tabs segments" role="tablist" aria-label="Controls">
        <button
          v-for="item in TABS"
          :id="`tab-${item.id}`"
          :key="item.id"
          type="button"
          role="tab"
          :aria-selected="tab === item.id"
          aria-controls="panel"
          @click="tab = item.id"
        >
          {{ item.label }}
        </button>
      </div>
      <div id="panel" class="panel" role="tabpanel" :aria-labelledby="`tab-${tab}`">
        <div v-if="photos.length > 1 && active && !onlySamples" class="scope">
          <div class="segments" role="group" aria-label="Changes apply to">
            <button type="button" :aria-pressed="!active.own" @click="setOwnLook(false)">
              All photos
            </button>
            <button type="button" :aria-pressed="!!active.own" @click="setOwnLook(true)">
              This photo only
            </button>
          </div>
        </div>
        <div v-show="tab === 'look'" class="look">
          <FilmPicker />
          <div class="sliders">
            <SliderRow
              v-for="control in shownControls(BASIC, settings)"
              :key="control.key"
              :control="control"
            />
          </div>
          <button type="button" class="reset" @click="change({ ...DEFAULTS, film: settings.film })">
            Reset all sliders
          </button>
        </div>
        <ProPanel v-if="tab === 'pro'" />
        <PresetPanel v-if="tab === 'presets'" />
      </div>
    </aside>

    <p v-if="message" class="message" role="status">{{ message }}</p>
    <div v-if="dropping" class="drop">Drop to add photos</div>
    <SaveDialog ref="saveDialog" />
    <AboutDialog ref="aboutDialog" />
  </div>
</template>

<style scoped>
.app {
  display: grid;
  height: 100dvh;
  grid-template: "header header" auto "main aside" minmax(0, 1fr) / minmax(0, 1fr) 348px;
}

header {
  display: flex;
  grid-area: header;
  align-items: center;
  gap: 8px;
  padding: 8px 16px;
  border-bottom: 1px solid var(--line);
  background: var(--panel);
}

h1 {
  font-size: 19px;
  font-stretch: 112%;
  font-weight: 700;
}

.about {
  min-height: 38px;
  padding: 0 8px;
  color: var(--muted);
}

.space {
  flex: 1;
}

main {
  display: grid;
  grid-area: main;
  min-width: 0;
  min-height: 0;
  grid-template-rows: minmax(0, 1fr);
  grid-auto-rows: auto;
}

.sample {
  padding: 0 16px 12px;
  text-align: center;
}

aside {
  display: flex;
  grid-area: aside;
  min-height: 0;
  flex-direction: column;
  border-left: 1px solid var(--line);
  background: var(--panel);
}

.tabs {
  margin: 12px 16px 0;
}

.tabs button,
.scope button {
  flex: 1;
}

.panel {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 16px;
}

.scope {
  margin-bottom: 16px;
}

.scope .segments {
  display: flex;
}

.sliders {
  display: grid;
  gap: 6px;
  margin-top: 12px;
}

.reset {
  min-height: 40px;
  color: var(--muted);
  text-decoration: underline;
}

.message {
  position: fixed;
  z-index: 10;
  bottom: 24px;
  left: 50%;
  width: max-content;
  max-width: calc(100vw - 32px);
  padding: 10px 16px;
  border-radius: var(--radius);
  background: var(--ink);
  color: var(--panel);
  transform: translateX(-50%);
}

.drop {
  position: fixed;
  z-index: 20;
  inset: 12px;
  display: grid;
  place-items: center;
  border: 3px dashed var(--ink);
  border-radius: 16px;
  background: color-mix(in srgb, var(--panel) 85%, transparent);
  font-size: 24px;
  font-weight: 600;
  pointer-events: none;
}

@media (max-width: 899px) {
  .app {
    grid-template: "header" auto "main" minmax(0, 1fr) "aside" minmax(230px, 40dvh) / minmax(0, 1fr);
  }

  header {
    gap: 6px;
    padding: 6px 10px;
  }

  header .button {
    padding: 0 11px;
  }

  .about {
    padding: 0 4px;
  }

  .sample {
    padding: 0 12px 8px;
    font-size: 13px;
  }

  aside {
    border-top: 1px solid var(--line);
    border-left: 0;
  }

  .tabs {
    margin: 8px 16px 0;
  }

  .panel {
    padding: 12px 16px calc(16px + env(safe-area-inset-bottom));
  }
}

/* A phone on its side is too low to stack everything, so the controls go next to the photo. */
@media (max-width: 899px) and (max-height: 500px) {
  .app {
    grid-template: "header header" auto "main aside" minmax(0, 1fr) / minmax(0, 1fr) minmax(
        260px,
        38vw
      );
  }

  aside {
    border-top: 0;
    border-left: 1px solid var(--line);
  }

  .sample {
    display: none;
  }
}

@media (max-width: 419px) {
  .wide-only {
    display: none;
  }
}
</style>
