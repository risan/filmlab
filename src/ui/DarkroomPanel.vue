<script setup lang="ts">
import { computed } from "vue";
import { DARKROOM, isChanged, shownControls, startValues, type ControlGroup } from "../controls";
import { paperFor, papersFor, usualPaper } from "../engine/film-model";
import { AUTO_PAPER, FORMATS } from "../engine/settings";
import { filmInfo, LAB_SCAN } from "../engine/stocks";
import { change, settings } from "../store";
import FilmData from "./FilmData.vue";
import PanelSection from "./kit/PanelSection.vue";
import SliderRow from "./kit/SliderRow.vue";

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
  DARKROOM.map((group) => {
    const controls = shownControls(group.controls, settings.value);
    const changed =
      isChanged(
        settings.value,
        controls.map(({ key }) => key),
      ) ||
      (group.paper && chosenOutput.value !== AUTO_PAPER);

    return { ...group, controls, changed };
  }).filter((group) => group.controls.length),
);

function reset({ controls, paper }: ControlGroup): void {
  change({
    ...startValues(controls.map(({ key }) => key)),
    ...(paper && { paper: AUTO_PAPER }),
  });
}
</script>

<template>
  <h2>Darkroom</h2>
  <p class="intro">What happens inside the film and in the lab. Every step can be changed.</p>
  <div class="choice format">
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
  </div>

  <PanelSection
    v-for="group in groups"
    :key="group.title"
    :title="group.title"
    :about="group.about"
    :changed="group.changed"
    @reset="reset(group)"
  >
    <div v-if="group.paper" class="choice">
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
  </PanelSection>

  <PanelSection title="Film data">
    <FilmData />
  </PanelSection>
</template>

<style scoped>
.intro {
  margin-top: var(--space-half);
  color: var(--muted);
}

.choice {
  display: grid;
  gap: var(--space-1);
}

.format {
  margin: var(--space-4) 0;
}
</style>
