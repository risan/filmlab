<script setup lang="ts">
import { ref, useTemplateRef } from "vue";
import { DEFAULTS, type Settings } from "../engine/settings";
import { filmCard } from "../films";
import { download } from "../io/export";
import { BUILT_IN, serializePresets, type Preset } from "../presets";
import { change, importPresets, notify, presets, savePreset, setPresets, settings } from "../store";

const name = ref("");
const picker = useTemplateRef<HTMLInputElement>("picker");

const isActive = (preset: Preset) =>
  (Object.keys(DEFAULTS) as (keyof Settings)[]).every(
    (key) => settings.value[key] === preset.settings[key],
  );

function save(): void {
  const text = name.value.trim();

  if (text) {
    const replaces = presets.value.some((preset) => preset.name === text);
    savePreset(text);
    notify(replaces ? `Updated “${text}”.` : `Saved “${text}”.`);
    name.value = "";
  }
}

function remove(preset: Preset): void {
  setPresets(presets.value.filter((other) => other !== preset));
}

function exportAll(): void {
  download(
    new Blob([serializePresets(presets.value)], { type: "application/json" }),
    "filmsim-presets.json",
  );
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
  <section>
    <h2>Your presets</h2>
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
    <ul v-if="presets.length > 0">
      <li v-for="preset in presets" :key="preset.name">
        <button
          type="button"
          class="preset"
          :aria-pressed="isActive(preset)"
          @click="change({ ...preset.settings })"
        >
          <i :style="{ background: filmCard(preset.settings.film).color }"></i>
          <span>{{ preset.name }}<small>{{ filmCard(preset.settings.film).name }}</small></span>
        </button>
        <button type="button" class="delete" @click="remove(preset)">
          Delete<span class="visually-hidden"> {{ preset.name }}</span>
        </button>
      </li>
    </ul>
    <p v-else class="hint">
      Saves the film and every slider. Presets stay in this browser until you export them.
    </p>
    <div class="files">
      <button type="button" class="button" @click="picker!.click()">Import file</button>
      <button type="button" class="button" :disabled="presets.length === 0" @click="exportAll">
        Export file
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

    <h2>Ideas</h2>
    <ul>
      <li v-for="preset in BUILT_IN" :key="preset.name">
        <button
          type="button"
          class="preset"
          :aria-pressed="isActive(preset)"
          @click="change({ ...preset.settings })"
        >
          <i :style="{ background: filmCard(preset.settings.film).color }"></i>
          <span>{{ preset.name }}<small>{{ filmCard(preset.settings.film).name }}</small></span>
        </button>
      </li>
    </ul>
  </section>
</template>

<style scoped>
h2 {
  margin-bottom: 8px;
  font-size: 16px;
  font-weight: 650;
}

.save,
.files {
  display: flex;
  gap: 8px;
}

.files {
  margin: 12px 0 24px;
}

ul {
  display: grid;
  gap: 6px;
  margin: 10px 0 0;
  padding: 0;
  list-style: none;
}

li {
  display: flex;
  align-items: center;
  gap: 8px;
}

.preset {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 10px;
  min-height: 46px;
  padding: 4px 12px 4px 0;
  overflow: hidden;
  border-radius: var(--radius);
  background: var(--raised);
  box-shadow: inset 0 0 0 1px var(--line);
  text-align: left;
}

.preset[aria-pressed="true"] {
  box-shadow: inset 0 0 0 2px var(--ink);
}

.preset i {
  align-self: stretch;
  width: 6px;
  margin: -4px 0;
}

small {
  display: block;
  color: var(--muted);
  font-size: 13px;
}

.delete {
  min-height: 40px;
  color: var(--muted);
  font-size: 13px;
  text-decoration: underline;
}

.hint {
  margin-top: 10px;
  color: var(--muted);
  font-size: 13px;
}
</style>
