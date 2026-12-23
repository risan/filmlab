<script setup lang="ts">
import { computed } from "vue";
import { PRO } from "../controls";
import { AUTO_PAPER, DEFAULTS, FORMATS } from "../engine/settings";
import { filmInfo, PAPERS } from "../engine/stocks";
import { change, settings } from "../store";
import FilmData from "./FilmData.vue";
import SliderRow from "./SliderRow.vue";

const film = computed(() => filmInfo(settings.value.film));
const isSlide = computed(() => film.value.type === "positive");
const usualPaper = computed(() => PAPERS.find((paper) => paper.id === film.value.paper)?.name);

const changed = (keys: readonly string[]) =>
  keys.some(
    (key) =>
      settings.value[key as keyof typeof DEFAULTS] !== DEFAULTS[key as keyof typeof DEFAULTS],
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

    <details v-for="group in PRO" :key="group.title">
      <summary>
        {{ group.title }}
        <span v-if="changed(group.controls.map((control) => control.key))" class="changed"
          >Changed</span
        >
      </summary>
      <p class="hint">{{ group.about }}</p>
      <p v-if="group.negativeOnly && isSlide" class="hint strong">
        Slide film is not printed, so these controls have no effect now.
      </p>
      <div v-if="group.negativeOnly" class="paper">
        <label for="paper">Paper</label>
        <select
          id="paper"
          class="field"
          :value="settings.paper"
          :disabled="isSlide"
          @change="change({ paper: ($event.target as HTMLSelectElement).value })"
        >
          <option :value="AUTO_PAPER">Usual paper{{ usualPaper ? ` (${usualPaper})` : "" }}</option>
          <option v-for="paper in PAPERS" :key="paper.id" :value="paper.id">
            {{ paper.name }}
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

.strong {
  color: var(--ink);
}
</style>
