<script setup lang="ts">
import {
  computed,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  useTemplateRef,
  watch,
  type Component,
} from "vue";
import { DEFAULTS, type Settings } from "../engine/settings";
import { isChanged } from "../controls";
import { ACCEPT } from "../io/decode";
import { keepPhotos } from "../kept-photos";
import { readLook } from "../look-link";
import { workOffline } from "../offline";
import { openShared } from "../shared-photos";
import {
  active,
  addFiles,
  addSamples,
  canRedo,
  canUndo,
  change,
  clearMessage,
  endGesture,
  followStorage,
  keepsPhotos,
  message,
  messageAction,
  openLook,
  panelOpen,
  photos,
  redo,
  rollOpen,
  setOwnLook,
  settings,
  showNext,
  undo,
} from "../store";
import CopyLookDialog from "./CopyLookDialog.vue";
import CropPanel from "./CropPanel.vue";
import DarkroomPanel from "./DarkroomPanel.vue";
import EditPanel from "./EditPanel.vue";
import { picking } from "./engine-host";
import FilmPanel from "./FilmPanel.vue";
import HelpDialog from "./HelpDialog.vue";
import AppIcon from "./kit/AppIcon.vue";
import AppLogo from "./kit/AppLogo.vue";
import type { IconName } from "./kit/icons";
import { AUTHOR_URL, isOnGitHub, SOURCE_URL } from "./links";
import PhotoRoll from "./PhotoRoll.vue";
import PhotoViewer from "./PhotoViewer.vue";
import PresetPanel from "./PresetPanel.vue";
import SaveDialog from "./SaveDialog.vue";

const TABS: { id: string; label: string; icon: IconName; panel: Component }[] = [
  { id: "film", label: "Film", icon: "film", panel: FilmPanel },
  { id: "edit", label: "Edit", icon: "edit", panel: EditPanel },
  { id: "crop", label: "Crop", icon: "crop", panel: CropPanel },
  { id: "darkroom", label: "Darkroom", icon: "darkroom", panel: DarkroomPanel },
  { id: "presets", label: "Presets", icon: "presets", panel: PresetPanel },
];

const tab = shallowRef(TABS[0]!);
const picker = useTemplateRef<HTMLInputElement>("picker");
const viewer = useTemplateRef("viewer");
const saveDialog = useTemplateRef("saveDialog");
const helpDialog = useTemplateRef("helpDialog");
const copyLookDialog = useTemplateRef("copyLookDialog");
const dropping = ref(false);
const onlySamples = computed(
  () => photos.value.length > 0 && photos.value.every((photo) => photo.sample),
);
const sliders = (Object.keys(DEFAULTS) as (keyof Settings)[]).filter((key) => key !== "film");

// Something that was being dragged there is gone now, and cannot say that it was let go.
watch([tab, panelOpen], endGesture);

function openTab(item: (typeof TABS)[number]): void {
  tab.value = item;
  panelOpen.value = true;
}

/** Arrow keys move between tabs, as in every other program. */
function moveTab(event: KeyboardEvent, step: number): void {
  const next = TABS[(TABS.indexOf(tab.value) + step + TABS.length) % TABS.length]!;
  openTab(next);
  (event.currentTarget as HTMLElement).querySelector<HTMLElement>(`#tab-${next.id}`)!.focus();
}

function pick(event: Event): void {
  const input = event.target as HTMLInputElement;
  addFiles(input.files ?? []);
  input.value = "";
}

/** Makes this the newest tab, with the photos and edits of the other one. */
const reload = () => location.reload();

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

/** Keys that work together with Ctrl, or Cmd on a Mac. */
const COMMANDS: Record<string, () => void> = {
  z: undo,
  "shift+z": redo,
  y: redo,
  s: () => active.value && saveDialog.value!.open(),
};
const KEYS: Record<string, () => void> = {
  h: () => {
    panelOpen.value = !panelOpen.value;
  },
  p: () => {
    rollOpen.value = !rollOpen.value;
  },
  c: () => openTab(TABS.find(({ id }) => id === "crop")!),
  z: () => viewer.value!.toggleZoom(),
  escape: () => {
    picking.value = undefined;
  },
  arrowleft: () => showNext(-1),
  arrowright: () => showNext(1),
  "?": () => helpDialog.value!.open(),
  o: () => viewer.value!.hold("key", true),
};

/** Also when Ctrl is down by now, or a window has opened: the key is up in any case. */
function keyUp(event: KeyboardEvent): void {
  if (event.key.toLowerCase() === "o") {
    viewer.value!.hold("key", false);
  }
}

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLInputElement && target.type !== "range";

function shortcut(event: KeyboardEvent): void {
  const target = event.target as HTMLElement;
  const key = event.key.toLowerCase();
  const command = event.ctrlKey || event.metaKey;

  if (isTyping(target) || event.altKey || isBlocked()) {
    return;
  }

  const action = command ? COMMANDS[event.shiftKey ? `shift+${key}` : key] : KEYS[key];
  // Sliders, tabs and the comparison handle use the arrow keys themselves.
  const taken = key.startsWith("arrow") && (event.defaultPrevented || target.closest("input"));

  if (action && !taken) {
    event.preventDefault();
    action();
  }
}

/** Runs the action of a message. What the action itself has to say must stay on screen. */
function answer(run: () => void): void {
  clearMessage();
  run();
}

/** Before that, nobody knows which photo is open, and a look belongs to it. */
let hasStarted = false;

/** Somebody came with a link to a look, or put one into the address of this page. */
function followLink(): void {
  if (!hasStarted || isBlocked()) {
    return;
  }

  const look = readLook(location.hash);

  if (look) {
    // A reload must not bring the look back over later changes.
    history.replaceState(history.state, "", location.pathname + location.search);
    openLook(look);
  }
}

const EVENTS: [keyof WindowEventMap, (event: never) => void][] = [
  ["dragover", dragOver],
  ["dragleave", dragLeave],
  ["drop", drop],
  ["paste", paste],
  ["keydown", shortcut],
  ["keyup", keyUp],
  ["storage", followStorage],
  ["hashchange", followLink],
];

onMounted(async () => {
  EVENTS.forEach(([name, listener]) => window.addEventListener(name, listener as EventListener));
  // A look that came while a window like Save was open. This event only goes down to the window, not up again.
  window.addEventListener("close", followLink, true);

  const restored = keepPhotos();
  void workOffline(restored);
  const hasPhotos = await restored;
  hasStarted = true;
  // Before other photos come, because a look is for the photo on screen.
  followLink();
  // After those of the last visit, so that they are the ones on screen.
  const hasShared = await openShared();

  if (!hasPhotos && !hasShared) {
    await addSamples();
  }
});

onBeforeUnmount(() => {
  EVENTS.forEach(([name, listener]) => window.removeEventListener(name, listener as EventListener));
  window.removeEventListener("close", followLink, true);
});
</script>

<template>
  <div class="app" :class="{ closed: !panelOpen }">
    <header>
      <h1><AppLogo />Film Lab</h1>
      <button
        type="button"
        class="icon-button"
        aria-label="Help"
        data-tip="Help and shortcuts"
        @click="helpDialog!.open()"
      >
        <AppIcon name="help" />
      </button>
      <span class="space"></span>
      <button
        type="button"
        class="icon-button"
        aria-label="Undo"
        data-tip="Undo"
        :disabled="!canUndo"
        @click="undo"
      >
        <AppIcon name="undo" />
      </button>
      <button
        type="button"
        class="icon-button"
        aria-label="Redo"
        data-tip="Redo"
        :disabled="!canRedo"
        @click="redo"
      >
        <AppIcon name="redo" />
      </button>
      <button
        type="button"
        class="button"
        :class="{ primary: onlySamples || photos.length === 0 }"
        aria-label="Add photos"
        @click="picker!.click()"
      >
        <AppIcon name="addPhotos" />
        <span class="word">Add<span class="wide-only"> photos</span></span>
      </button>
      <button
        type="button"
        class="button"
        :class="{ primary: !onlySamples && photos.length > 0 }"
        :disabled="!active"
        aria-label="Save"
        @click="saveDialog!.open()"
      >
        <AppIcon name="save" /><span class="word">Save</span>
      </button>
      <button
        type="button"
        class="icon-button tip-left panel-button"
        aria-label="Controls"
        aria-controls="controls"
        :aria-expanded="panelOpen"
        :data-tip="panelOpen ? 'Hide controls' : 'Show controls'"
        @click="panelOpen = !panelOpen"
      >
        <AppIcon name="sidebar" />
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
      <PhotoViewer
        ref="viewer"
        :cropping="tab.id === 'crop' && panelOpen && !!active"
        @choose="picker!.click()"
        @done="openTab(TABS[1]!)"
      />
      <p v-if="onlySamples" class="sample">Sample photos. Yours will never leave your device.</p>
      <p v-else-if="!keepsPhotos && photos.length > 0" class="other-tab" role="status">
        Film Lab is open in a newer tab, so changes here are not kept.
        <button type="button" @click="reload">Go on here</button>
      </p>
      <PhotoRoll v-if="photos.length > 0 && rollOpen" />
    </main>

    <aside id="controls" aria-label="Controls">
      <div
        class="tabs"
        role="tablist"
        aria-label="Controls"
        @keydown.left.exact.prevent="moveTab($event, -1)"
        @keydown.right.exact.prevent="moveTab($event, 1)"
      >
        <button
          v-for="item in TABS"
          :id="`tab-${item.id}`"
          :key="item.id"
          type="button"
          role="tab"
          :aria-selected="tab === item"
          :tabindex="tab === item ? 0 : -1"
          aria-controls="panel"
          @click="openTab(item)"
        >
          <AppIcon :name="item.icon" /><span class="label">{{ item.label }}</span>
        </button>
      </div>
      <button
        type="button"
        class="icon-button fold"
        aria-label="Controls"
        aria-controls="panel"
        :aria-expanded="panelOpen"
        @click="panelOpen = !panelOpen"
      >
        <AppIcon name="chevron" />
      </button>
      <div
        v-show="panelOpen"
        id="panel"
        class="panel"
        role="tabpanel"
        :aria-labelledby="`tab-${tab.id}`"
      >
        <div
          v-if="photos.length > 1 && active && !onlySamples && tab.id !== 'crop'"
          class="segments scope"
          role="group"
          aria-label="Changes apply to"
        >
          <button type="button" :aria-pressed="!active.own" @click="setOwnLook(false)">
            All photos
          </button>
          <button type="button" :aria-pressed="!!active.own" @click="setOwnLook(true)">
            This photo only
          </button>
        </div>
        <!-- Without looks of their own, all photos look the same anyway. -->
        <button
          v-if="tab.id !== 'crop' && photos.length > 1 && photos.some((photo) => photo.own)"
          type="button"
          class="link copy-look"
          @click="copyLookDialog!.open()"
        >
          <AppIcon name="copy" />Copy this look to other photos
        </button>
        <KeepAlive><component :is="tab.panel" /></KeepAlive>
        <button
          v-if="tab.id !== 'presets' && tab.id !== 'crop'"
          type="button"
          class="link reset"
          :disabled="!isChanged(settings, sliders)"
          @click="change({ ...DEFAULTS, film: settings.film })"
        >
          <AppIcon name="reset" />Reset all sliders
        </button>
      </div>
      <footer>
        <a :href="AUTHOR_URL" target="_blank" rel="noopener">Made by Risan</a>
        <a :href="SOURCE_URL" target="_blank" rel="noopener">
          <AppIcon v-if="isOnGitHub" name="github" />Source code
        </a>
      </footer>
    </aside>

    <div v-if="message" class="message">
      <span role="status">{{ message }}</span>
      <button v-if="messageAction" type="button" @click="answer(messageAction.run)">
        {{ messageAction.label }}
      </button>
    </div>
    <div v-if="dropping" class="drop">Drop to add photos</div>
    <SaveDialog ref="saveDialog" />
    <HelpDialog ref="helpDialog" />
    <CopyLookDialog ref="copyLookDialog" />
  </div>
</template>

<style scoped>
.app {
  display: grid;
  container: app / inline-size;
  height: 100dvh;
  grid-template: "header header" auto "main aside" minmax(0, 1fr) / minmax(0, 1fr) auto;
}

header {
  display: flex;
  grid-area: header;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-3) var(--space-2) var(--space-4);
  border-bottom: 1px solid var(--line);
  background: var(--panel);
}

h1 {
  display: flex;
  /* Another font can be wider. Then the name is cut off, and not the last button. */
  overflow: hidden;
  min-width: 0;
  align-items: center;
  gap: var(--space-2);
  font: var(--type-title);
  font-stretch: 112%;
  font-weight: 750;
  white-space: nowrap;
}

.space {
  flex: 1;
}

main {
  display: flex;
  grid-area: main;
  min-width: 0;
  min-height: 0;
  flex-direction: column;
  /* On a low screen with large text, what is under the toolbar can be scrolled to. The toolbar always stays. */
  overflow: hidden auto;
  /* Seen on an iPhone: the height from before the panel opened. So the content has no say in it. */
  contain: size;
}

main > * {
  flex: none;
}

/* At least as high as the toolbar. */
main > :first-child {
  flex: 1 0 auto;
}

.sample,
.other-tab {
  padding: 0 var(--space-4) var(--space-3);
  color: var(--muted);
  text-align: center;
}

.other-tab button {
  color: var(--accent);
  text-decoration: underline;
}

aside {
  position: relative;
  display: flex;
  grid-area: aside;
  width: 360px;
  min-height: 0;
  flex-direction: column;
  border-left: 1px solid var(--line);
  background: var(--panel);
}

.closed aside,
.fold {
  display: none;
}

.tabs {
  display: flex;
  container: tabs / inline-size;
  flex: none;
  gap: var(--space-1);
  padding: 0 var(--space-2);
  border-bottom: 1px solid var(--line);
}

.tabs button {
  position: relative;
  display: grid;
  /* Long names get more room than short ones. */
  flex: 1 1 auto;
  min-width: 0;
  gap: var(--space-1);
  padding: var(--space-2) 0;
  justify-items: center;
  color: var(--muted);
  font: var(--type-micro);
}

.label {
  overflow: hidden;
  max-width: 100%;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* With larger text, there is only room for the name of the open one. A screen reader still reads them all. */
@container tabs (width < calc(24px + 9.9rem)) {
  [aria-selected="false"] .label {
    position: absolute;
    width: 1px;
    height: 1px;
    clip-path: inset(50%);
  }
}

.tabs button:hover {
  color: var(--ink);
}

.tabs button:focus-visible {
  outline-offset: -2px;
}

.tabs button[aria-selected="true"] {
  color: var(--ink);
}

.tabs button[aria-selected="true"]::after {
  position: absolute;
  right: var(--space-3);
  bottom: -1px;
  left: var(--space-3);
  height: 2px;
  border-radius: var(--radius-round);
  background: var(--accent);
  content: "";
}

.panel {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 0 var(--space-4) var(--space-4);
  /* The title of an open section covers this part. */
  scroll-padding-top: calc(var(--control) + var(--space-3));
  scrollbar-color: var(--track) transparent;
  scrollbar-width: thin;
}

/* Instead of padding, which would keep the titles away from the top. */
.panel::before {
  display: block;
  height: var(--space-4);
  content: "";
}

footer {
  --icon: 16px;
  display: flex;
  flex: none;
  justify-content: space-between;
  padding: var(--space-2) var(--space-4);
  border-top: 1px solid var(--line);
  font: var(--type-caption);
}

footer a {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  color: var(--muted);
  text-decoration: none;
}

footer a:hover {
  color: var(--ink);
  text-decoration: underline;
}

.scope {
  margin-bottom: var(--space-4);
}

/* Belongs to the choice above it. */
.scope:has(+ .copy-look) {
  margin-bottom: var(--space-1);
}

.copy-look {
  --icon: 16px;
  margin-bottom: var(--space-2);
}

.reset {
  --icon: 16px;
  margin-top: var(--space-3);
}

.message {
  position: fixed;
  z-index: 10;
  bottom: var(--space-6);
  left: 50%;
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-4);
  width: max-content;
  max-width: calc(100vw - 2 * var(--space-4));
  padding: var(--space-3) var(--space-4);
  border-radius: var(--radius);
  background: var(--ink);
  color: var(--panel);
  transform: translateX(-50%);
}

.message span {
  min-width: 0;
  overflow-wrap: anywhere;
}

.message button {
  flex: none;
  font: var(--type-label);
  text-decoration: underline;
}

.drop {
  position: fixed;
  z-index: 20;
  inset: var(--space-3);
  display: grid;
  place-items: center;
  border: 2px dashed var(--accent);
  border-radius: var(--radius-large);
  background: color-mix(in srgb, var(--panel) 85%, transparent);
  font: var(--type-heading);
  pointer-events: none;
}

@media (max-width: 899px) {
  .app {
    grid-template: "header" auto "main" minmax(0, 1fr) "aside" 42dvh / minmax(0, 1fr);
  }

  /* The tabs stay, so one tap opens the controls again. */
  .app.closed {
    grid-template-rows: auto minmax(0, 1fr) auto;
  }

  header {
    gap: var(--space-1);
    padding: var(--space-1) var(--space-2) var(--space-1) var(--space-3);
  }

  header .button {
    padding: 0 var(--space-3) 0 var(--space-2);
  }

  .sample {
    padding: 0 var(--space-3) var(--space-2);
    font: var(--type-caption);
  }

  aside,
  .closed aside {
    display: flex;
    width: auto;
    border-top: 1px solid var(--line);
    border-left: 0;
  }

  .panel {
    padding-bottom: calc(var(--space-4) + env(safe-area-inset-bottom));
  }

  .panel::before {
    height: var(--space-3);
  }

  /* Help has the same links. */
  .panel-button,
  footer {
    display: none;
  }

  .tabs {
    padding-right: calc(var(--control) + var(--space-1));
  }

  .fold {
    position: absolute;
    top: var(--space-1);
    right: var(--space-1);
    display: grid;
  }

  .closed .fold .icon {
    transform: rotate(180deg);
  }

  .closed .tabs {
    padding-bottom: env(safe-area-inset-bottom);
    border-bottom: 0;
  }
}

/* Here the photo needs the room more. A large phone on its side is wider than 899 pixels. */
@media (max-width: 899px) and (max-height: 600px), (max-height: 500px) {
  .sample {
    display: none;
  }
}

/* A phone on its side is too low to stack everything, so the controls go next to the photo. */
@media (min-width: 560px) and (max-width: 899px) and (max-height: 500px) {
  .app,
  .app.closed {
    grid-template: "header header" auto "main aside" minmax(0, 1fr) / minmax(0, 1fr) auto;
  }

  aside {
    width: max(260px, 38vw);
    border-top: 0;
    border-left: 1px solid var(--line);
  }

  .closed aside,
  .fold {
    display: none;
  }

  .tabs {
    padding-right: var(--space-2);
  }

  .panel-button {
    display: grid;
  }
}

/*
 * What the top bar has room for depends on the size of the text as well: the buttons and gaps have a fixed size, the
 * words do not. From 560 pixels, there can be one more button.
 */
@container app ((width < calc(302px + 11.5rem)) or ((width >= 560px) and (width < calc(350px + 11.5rem)))) {
  .wide-only {
    display: none;
  }
}

/*
 * The smallest phones have no room for the name next to all buttons. The logo stays.
 */
@container app ((width < calc(302px + 8.5rem)) or ((width >= 560px) and (width < calc(350px + 8.5rem)))) {
  h1 {
    gap: 0;
    font-size: 0;
  }
}

@container app (width < calc(296px + 3.9rem)) {
  header .button {
    padding: 0 var(--space-3);
  }

  .word {
    display: none;
  }
}
</style>
