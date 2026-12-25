<script setup lang="ts">
import { computed, onActivated, onDeactivated } from "vue";
import {
  EDIT,
  isChanged,
  keysOf,
  resetValues,
  shownControls,
  type ControlGroup,
} from "../controls";
import { CURVE_KEYS } from "../engine/settings";
import { finish } from "../finish";
import { change, settings } from "../store";
import CurveEditor from "./CurveEditor.vue";
import { engine, histogram } from "./engine-host";
import FinishFields from "./FinishFields.vue";
import PanelSection from "./kit/PanelSection.vue";
import SliderRow from "./kit/SliderRow.vue";
import ToneHistogram from "./kit/ToneHistogram.vue";
import SliderParts from "./SliderParts.vue";

const groups = computed(() =>
  EDIT.map((group) => ({
    ...group,
    controls: shownControls(group.controls, settings.value),
  })).filter((group) => group.controls.length > 0 || group.tool === "curves"),
);
const changed = (group: ControlGroup) =>
  isChanged(settings.value, group.tool === "curves" ? [...CURVE_KEYS] : keysOf(group.controls));
const hasParts = (
  group: ControlGroup,
): group is ControlGroup & Required<Pick<ControlGroup, "parts">> => group.parts !== undefined;

// Counting costs a little time with every change, so it only happens while somebody can see it.
onActivated(() => {
  if (engine.value) {
    engine.value.onHistogram = (counts) => {
      histogram.value = counts;
    };
    engine.value.invalidate();
  }
});
onDeactivated(() => {
  if (engine.value) {
    engine.value.onHistogram = undefined;
  }
});
</script>

<template>
  <h2>Edit</h2>
  <ToneHistogram class="tones" />
  <PanelSection
    v-for="group in groups"
    :key="group.title"
    :title="group.title"
    :icon="group.icon"
    :about="group.about"
    :changed="changed(group)"
    :open="group.open"
    @reset="change(resetValues(group.title))"
  >
    <CurveEditor v-if="group.tool === 'curves'" />
    <SliderParts v-else-if="hasParts(group)" :group="group" />
    <template v-else>
      <SliderRow v-for="control in group.controls" :key="control.key" :control="control" />
    </template>
  </PanelSection>
  <PanelSection
    title="Border and date"
    icon="border"
    about="The same for all photos. Saved files get them too."
    :changed="finish.border !== 'none' || finish.stamp !== 'none'"
    @reset="Object.assign(finish, { border: 'none', stamp: 'none', look: 'digits', order: 'ymd' })"
  >
    <FinishFields />
  </PanelSection>
</template>

<style scoped>
.tones {
  height: 64px;
  margin: var(--space-3) 0;
  border-radius: var(--radius-small);
  background: var(--raised);
}
</style>
