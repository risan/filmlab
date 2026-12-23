<script setup lang="ts">
import { computed } from "vue";
import { PRO, shownControls } from "../controls";
import { paperFor, papersFor, usualPaper } from "../engine/film-model";
import { AUTO_PAPER, DEFAULTS, FORMATS } from "../engine/settings";
import { filmInfo, LAB_SCAN } from "../engine/stocks";
import { change, settings } from "../store";
import FilmData from "./FilmData.vue";
import SliderRow from "./SliderRow.vue";

const film = computed(() => filmInfo(settings.value.film));
const outputs = computed(() => [{ id: LAB_SCAN, name: "Lab scan" }, ...papersFor(film.value)]);
const usualOutput = computed(
  () => outputs.value.find((output) => output.id === usualPaper(film.value))!.name,
);
/** A paper that does not fit this film is not in use, so the list shows the usual one. */
const chosenOutput = computed(() =>
  settings.value.paper === paperFor(film.value, settings.value) ? settings.value.paper : AUTO_PAPER,
);

/** The groups with the controls that do something for this film. */
const groups = computed(() =>
  PRO.map((group) => {
    const controls = shownControls(group.controls, settings.value);
    const changed =
      controls.some(({ key }) => settings.value[key] !== DEFAULTS[key]) ||
      (group.paper && chosenOutput.value !== AUTO_PAPER);

    return { ...group, controls, changed };
  }).filter((group) => group.controls.length),
);
</script>

<template>
  <div class="groups">
    <section class="format">
      <label for="format">Film format</label>
      <select
        id="format"
        class="field"
        :value="settings.format"
        @change="change({ format: ($event.target as HTMLSelectElement).value })"
      >
        <option v-for="(format, id) in FORMATS" :key="id" :value="id">{{ format.name }}</option>
      </select>
      <p class="hint">Larger film shows less grain and finer detail.</p>
    </section>

    <details v-for="group in groups" :key="group.title">
      <summary>
        {{ group.title }}
        <span v-if="group.changed" class="changed">Changed</span>
      </summary>
      <p class="hint">{{ group.about }}</p>
      <div v-if="group.paper" class="paper">
        <label for="paper">Scan or paper</label>
        <select
          id="paper"
          class="field"
          :value="chosenOutput"
          @change="change({ paper: ($event.target as HTMLSelectElement).value })"
        >
          <option :value="AUTO_PAPER">Usual ({{ usualOutput }})</option>
          <option v-for="output in outputs" :key="output.id" :value="output.id">
            {{ output.name }}
          </option>
        </select>
      </div>
      <SliderRow v-for="control in group.controls" :key="control.key" :control="control" />
    </details>

    <details>
      <summary>Film data</summary>
      <FilmData />
    </details>
  </div>
</template>

<style scoped>
.groups {
  display: grid;
}

.format,
.paper {
  display: grid;
  gap: 4px;
}

.format {
  padding-bottom: 16px;
}

details {
  border-top: 1px solid var(--line);
}

summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 46px;
  font-weight: 600;
  cursor: pointer;
  list-style: none;
}

summary::-webkit-details-marker {
  display: none;
}

summary::after {
  width: 8px;
  height: 8px;
  margin-right: 4px;
  border-right: 2px solid var(--muted);
  border-bottom: 2px solid var(--muted);
  content: "";
  transform: rotate(45deg);
}

details[open] > summary::after {
  transform: rotate(225deg);
}

.changed {
  margin-right: 10px;
  margin-left: auto;
  color: var(--muted);
  font-size: 13px;
  font-weight: 400;
}

details[open] {
  padding-bottom: 16px;
}

details > :not(summary) + * {
  margin-top: 10px;
}

.hint {
  color: var(--muted);
  font-size: 13px;
}
</style>
