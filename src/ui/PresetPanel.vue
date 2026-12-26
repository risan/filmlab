<script setup lang="ts">
import { nextTick, ref, toRaw, useTemplateRef, watch } from "vue";
import { DEFAULTS, type Settings } from "../engine/settings";
import { filmCard } from "../films";
import { download, fileName } from "../io/export";
import { lookToCube } from "../io/lut";
import { lookHash } from "../look-link";
import { BUILT_IN, serializePresets, type Preset } from "../presets";
import {
  change,
  deletePreset,
  importPresets,
  notify,
  presets,
  savePreset,
  settings,
} from "../store";
import { engine } from "./engine-host";
import AppIcon from "./kit/AppIcon.vue";
import MakerBadge from "./kit/MakerBadge.vue";

const name = ref("");
const picker = useTemplateRef<HTMLInputElement>("picker");
/** Shown when the browser can neither copy nor share it. */
const link = ref("");
const linkField = useTemplateRef<HTMLInputElement>("linkField");

const sharesByTouch =
  window.matchMedia("(pointer: coarse)").matches && typeof navigator.share === "function";

const isActive = (preset: Preset) =>
  (Object.keys(DEFAULTS) as (keyof Settings)[]).every(
    (key) => settings.value[key] === preset.settings[key],
  );

function save(): void {
  const text = name.value.trim();

  if (text) {
    savePreset(text);
    name.value = "";
  }
}

watch(
  [settings, name],
  () => {
    link.value = "";
  },
  { deep: true },
);

const titleOfLook = () => name.value.trim() || [...presets.value, ...BUILT_IN].find(isActive)?.name;

/** Phones have a list of apps and people to send a link to. Everybody else pastes it somewhere. */
async function shareLook(): Promise<void> {
  const title = titleOfLook();
  const url = `${location.origin}/${lookHash(toRaw(settings.value), title)}`;

  try {
    if (sharesByTouch) {
      await navigator.share({ title: title ? `${title}: Film Lab` : "Film Lab", url });
    } else {
      await navigator.clipboard.writeText(url);
      notify("Copied a link to this look. Your photos are not in it.");
    }
  } catch (error) {
    if (!(error instanceof DOMException && error.name === "AbortError")) {
      link.value = url;
      await nextTick();
      linkField.value!.select();
    }
  }
}

const isSavingColors = ref(false);

async function saveColors(): Promise<void> {
  const title = titleOfLook() ?? filmCard(settings.value.film).name;
  isSavingColors.value = true;

  try {
    const blob = await lookToCube(engine.value!, { ...toRaw(settings.value) }, title);
    download({ name: `${fileName(title)}.cube`, blob });
    notify("Saved the colours of this look. Open the file in your video program as a LUT.");
  } catch (error) {
    console.error(error);
    notify("The colours could not be saved. Try again.");
  } finally {
    isSavingColors.value = false;
  }
}

function exportAll(): void {
  download({
    name: "filmlab-presets.json",
    blob: new Blob([serializePresets(presets.value)], { type: "application/json" }),
  });
}

async function pick(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];

  if (file) {
    await importPresets(file);
  }

  input.value = "";
}
</script>

<template>
  <h2>Presets</h2>
  <p class="intro">A preset keeps the film and every slider, to use them on other photos.</p>
  <form class="save" @submit.prevent="save">
    <label for="preset-name" class="visually-hidden">Preset name</label>
    <input
      id="preset-name"
      v-model="name"
      class="field"
      maxlength="60"
      placeholder="Name this look"
      autocomplete="off"
    />
    <button type="submit" class="button" :disabled="!name.trim()">Save preset</button>
  </form>

  <button type="button" class="button share" data-pagepulse-click="Share look" @click="shareLook">
    <AppIcon name="link" />{{
      sharesByTouch ? "Share a link to this look" : "Copy a link to this look"
    }}
  </button>
  <label v-if="link" class="link">
    This browser could not copy the link. Copy it from here:
    <input ref="linkField" class="field" readonly :value="link" @focus="linkField!.select()" />
  </label>

  <button
    type="button"
    class="button share"
    data-pagepulse-click="Save LUT"
    :disabled="!engine || isSavingColors"
    @click="saveColors"
  >
    <AppIcon name="exportFile" />Save this look for video
  </button>
  <p class="hint video">
    A colour file (LUT) for DaVinci Resolve and other video programs. It holds the colours only,
    without grain, glow and vignette.
  </p>

  <section>
    <h3>Your presets</h3>
    <ul v-if="presets.length > 0">
      <li v-for="preset in presets" :key="preset.name">
        <button
          type="button"
          class="preset"
          :aria-pressed="isActive(preset)"
          @click="change({ ...preset.settings })"
        >
          <MakerBadge :maker="filmCard(preset.settings.film).maker" />
          <span>{{ preset.name }}<small>{{ filmCard(preset.settings.film).name }}</small></span>
        </button>
        <button
          type="button"
          class="icon-button"
          :aria-label="`Delete ${preset.name}`"
          @click="deletePreset(preset)"
        >
          <AppIcon name="trash" />
        </button>
      </li>
    </ul>
    <p v-else class="hint">None yet. They stay in this browser until you export them.</p>
    <div class="files">
      <button type="button" class="button" @click="picker!.click()">
        <AppIcon name="importFile" />Import file
      </button>
      <button type="button" class="button" :disabled="presets.length === 0" @click="exportAll">
        <AppIcon name="exportFile" />Export file
      </button>
      <input
        ref="picker"
        type="file"
        accept=".json,application/json"
        hidden
        data-testid="preset-file"
        @change="pick"
      />
    </div>
  </section>

  <section>
    <h3>Ideas</h3>
    <ul>
      <li v-for="preset in BUILT_IN" :key="preset.name">
        <button
          type="button"
          class="preset"
          :aria-pressed="isActive(preset)"
          @click="change({ ...preset.settings })"
        >
          <MakerBadge :maker="filmCard(preset.settings.film).maker" />
          <span>{{ preset.name }}<small>{{ filmCard(preset.settings.film).name }}</small></span>
        </button>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.intro {
  margin-top: var(--space-half);
  color: var(--muted);
}

.save,
.files {
  display: flex;
  gap: var(--space-2);
}

.save {
  margin-top: var(--space-4);
}

.link {
  display: grid;
  gap: var(--space-1);
  margin-top: var(--space-2);
  color: var(--muted);
}

.share {
  width: 100%;
  margin-top: var(--space-2);
}

.video {
  margin-top: var(--space-1);
}

section {
  display: grid;
  gap: var(--space-3);
  margin-top: var(--space-6);
}

ul {
  display: grid;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}

li {
  display: flex;
  align-items: center;
  gap: var(--space-1);
}

.preset {
  display: flex;
  min-width: 0;
  flex: 1;
  align-items: center;
  gap: var(--space-3);
  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius);
  background: var(--raised);
  font: var(--type-label);
  overflow-wrap: anywhere;
  text-align: left;
}

.preset:hover {
  background: var(--hover);
}

.preset[aria-pressed="true"] {
  box-shadow: inset 0 0 0 2px var(--accent);
}

small {
  display: block;
  color: var(--muted);
  font: var(--type-caption);
}
</style>
