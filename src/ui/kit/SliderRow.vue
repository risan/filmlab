<script setup lang="ts">
import type { Control } from "../../controls";
import { DEFAULTS, RANGES } from "../../engine/settings";
import { change, dragging, endGesture, settings } from "../../store";
import SliderField from "./SliderField.vue";

const { control } = defineProps<{ control: Control }>();

function drag(value: number): void {
  dragging.value = true;
  change({ [control.key]: value }, control.key);
}

function finish(): void {
  dragging.value = false;
  endGesture();
}
</script>

<template>
  <SliderField
    :label="control.label"
    :value="settings[control.key]"
    :range="RANGES[control.key]"
    :neutral="DEFAULTS[control.key]"
    :unit="control.unit"
    :hint="control.hint"
    :colors="control.colors"
    @drag="drag"
    @set="change({ [control.key]: $event })"
    @finish="finish"
  />
</template>
