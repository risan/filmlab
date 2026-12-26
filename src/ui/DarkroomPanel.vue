<script setup lang="ts">
import { computed } from "vue";
import { DARKROOM, isChanged, keysOf, resetValues, shownControls } from "../controls";
import { hasFormats, paperFor } from "../engine/film-model";
import { AUTO_PAPER } from "../engine/settings";
import { filmInfo } from "../engine/stocks";
import { FORMAT_CHOICES, outputChoices } from "../films";
import { change, settings } from "../store";
import FilmData from "./FilmData.vue";
import PanelSection from "./kit/PanelSection.vue";
import SelectField from "./kit/SelectField.vue";
import SliderRow from "./kit/SliderRow.vue";

const film = computed(() => filmInfo(settings.value.film));
const outputs = computed(() => outputChoices(film.value));
/** A paper that does not fit this film is not in use, so the list shows the usual one. */
const chosenOutput = computed(() =>
  settings.value.paper === paperFor(film.value, settings.value) ? settings.value.paper : AUTO_PAPER,
);

/** The groups with the controls that do something for this film. */
const groups = computed(() =>
  DARKROOM.map((group) => {
    const controls = shownControls(group.controls, settings.value);
    const changed =
      isChanged(settings.value, keysOf(controls)) ||
      (group.tool === "paper" && chosenOutput.value !== AUTO_PAPER);

    // The text is about all sliders of the group. Without a roll of film, some of them are missing.
    const isWhole = hasFormats(film.value) || controls.length === group.controls.length;

    return { ...group, about: isWhole ? group.about : undefined, controls, changed };
  }).filter((group) => group.controls.length),
);
</script>

<template>
  <h2>Darkroom</h2>
  <p class="intro">
    What happens inside the {{ film.type === "digital" ? "camera" : "film and in the lab" }}. Every
    step can be changed.
  </p>
  <div v-if="hasFormats(film)" class="format">
    <SelectField
      label="Film format"
      :choices="FORMAT_CHOICES"
      :model-value="settings.format"
      @update:model-value="change({ format: $event })"
    />
    <p class="hint">Larger film shows less grain and finer detail.</p>
  </div>

  <PanelSection
    v-for="group in groups"
    :key="group.title"
    :title="group.title"
    :icon="group.icon"
    :about="group.about"
    :changed="group.changed"
    @reset="change(resetValues(group.title))"
  >
    <SelectField
      v-if="group.tool === 'paper'"
      label="Scan or paper"
      searchable
      :choices="outputs"
      :neutral="AUTO_PAPER"
      :model-value="chosenOutput"
      @update:model-value="change({ paper: $event })"
    />
    <SliderRow v-for="control in group.controls" :key="control.key" :control="control" />
  </PanelSection>

  <PanelSection :title="film.type === 'digital' ? 'Camera data' : 'Film data'" icon="data">
    <FilmData />
  </PanelSection>
</template>

<style scoped>
.intro {
  margin-top: var(--space-half);
  color: var(--muted);
}

.format {
  display: grid;
  gap: var(--space-1);
  margin: var(--space-4) 0;
}
</style>
