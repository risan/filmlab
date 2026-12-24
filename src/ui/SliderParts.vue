<script setup lang="ts">
import { computed, onDeactivated, ref, useTemplateRef } from "vue";
import { isChanged, type Control, type ControlGroup } from "../controls";
import { mixColorOf } from "../engine/edit";
import { notify, settings } from "../store";
import { picking } from "./engine-host";
import AppIcon from "./kit/AppIcon.vue";
import SliderRow from "./kit/SliderRow.vue";

/** The sliders of one part of a long group, for example of one colour. */
const { group } = defineProps<{
  group: ControlGroup & { parts: { name: string; color: string }[] };
}>();
/** Eight colours speak for themselves, and have no room for words. */
const hasNames = group.parts.length <= 3;
const chosen = ref(group.parts[0]!.name);
const picker = useTemplateRef<HTMLButtonElement>("picker");
const shown = computed(() =>
  group.controls.filter(({ part }) => part === undefined || part === chosen.value),
);
const keysOfPart = (name: string) =>
  group.controls.filter(({ part }: Control) => part === name).map(({ key }) => key);

function pick(): void {
  picking.value = picking.value
    ? undefined
    : (rgb) => {
        const name = mixColorOf(rgb);
        picker.value?.focus();

        if (name) {
          chosen.value = name;
        } else {
          notify("There is no colour here. Press “Pick from photo” and try another place.");
        }
      };
}

onDeactivated(() => {
  picking.value = undefined;
});
</script>

<template>
  <div :class="hasNames ? 'segments' : 'parts'" role="group" :aria-label="group.title">
    <button
      v-for="part in group.parts"
      :key="part.name"
      type="button"
      :aria-label="part.name"
      :title="hasNames ? undefined : part.name"
      :aria-pressed="chosen === part.name"
      @click="chosen = part.name"
    >
      <i :style="{ background: part.color }"></i>{{ hasNames ? part.name : "" }}
      <span v-if="isChanged(settings, keysOfPart(part.name))" class="changed">
        <span class="visually-hidden">Changed</span>
      </span>
    </button>
  </div>
  <button
    v-if="group.tool === 'mixer'"
    ref="picker"
    type="button"
    class="button"
    :class="{ primary: picking }"
    :aria-pressed="!!picking"
    @click="pick"
  >
    <AppIcon name="pick" />{{ picking ? "Press a colour in the photo" : "Pick from photo" }}
  </button>
  <SliderRow v-for="control in shown" :key="control.key" :control="control" />
</template>

<style scoped>
.parts {
  display: flex;
  justify-content: space-between;
}

.parts button {
  position: relative;
  display: grid;
  width: var(--control-small);
  height: var(--control-small);
  place-items: center;
  border-radius: var(--radius-round);
}

i {
  width: var(--space-5);
  height: var(--space-5);
  border-radius: var(--radius-round);
  box-shadow: 0 0 0 1px var(--line);
}

.segments button {
  position: relative;
  padding: 0 var(--space-1);
}

.segments i {
  width: var(--space-3);
  height: var(--space-3);
}

.parts button[aria-pressed="true"] i {
  box-shadow:
    0 0 0 2px var(--panel),
    0 0 0 4px var(--accent);
}

.changed {
  position: absolute;
  bottom: 0;
  width: var(--space-1);
  height: var(--space-1);
  border-radius: var(--radius-round);
  background: var(--accent);
}
</style>
