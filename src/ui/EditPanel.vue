<script setup lang="ts">
import { computed } from "vue";
import { EDIT, isChanged, shownControls, startValues, type ControlGroup } from "../controls";
import { change, settings } from "../store";
import PanelSection from "./kit/PanelSection.vue";
import SliderRow from "./kit/SliderRow.vue";

const keysOf = ({ controls }: ControlGroup) => controls.map(({ key }) => key);
const groups = computed(() =>
  EDIT.map((group) => ({ ...group, controls: shownControls(group.controls, settings.value) })),
);
</script>

<template>
  <h2>Edit</h2>
  <div class="sections">
    <PanelSection
      v-for="group in groups"
      :key="group.title"
      :title="group.title"
      :changed="isChanged(settings, keysOf(group))"
      open
      @reset="change(startValues(keysOf(group)))"
    >
      <SliderRow v-for="control in group.controls" :key="control.key" :control="control" />
    </PanelSection>
  </div>
</template>

<style scoped>
.sections {
  margin-top: var(--space-3);
}
</style>
