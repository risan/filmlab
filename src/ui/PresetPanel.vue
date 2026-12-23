<script setup lang="ts">
import { ref, useTemplateRef } from "vue";
import { DEFAULTS, type Settings } from "../engine/settings";
import { filmCard } from "../films";
import { download } from "../io/export";
import { BUILT_IN, serializePresets, type Preset } from "../presets";
import { change, deletePreset, importPresets, presets, savePreset, settings } from "../store";
import AppIcon from "./kit/AppIcon.vue";
import MakerBadge from "./kit/MakerBadge.vue";

const name = ref("");
const picker = useTemplateRef<HTMLInputElement>("picker");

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
