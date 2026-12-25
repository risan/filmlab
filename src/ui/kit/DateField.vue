<script setup lang="ts">
import "cally";
import { computed, useId, useTemplateRef } from "vue";
import AppIcon from "./AppIcon.vue";
import FieldPopup from "./FieldPopup.vue";

const { label, min, max } = defineProps<{ label: string; min: string; max: string }>();
/** A day such as 2026-12-24. */
const model = defineModel<string>({ required: true });

const id = useId();
const trigger = useTemplateRef<HTMLButtonElement>("trigger");
const popup = useTemplateRef("popup");
const calendar = useTemplateRef<HTMLElement>("calendar");
const text = computed(() =>
  new Date(`${model.value}T00:00Z`).toLocaleDateString("en-GB", {
    dateStyle: "long",
    timeZone: "UTC",
  }),
);

function choose({ currentTarget }: Event): void {
  model.value = (currentTarget as HTMLElement & { value: string }).value;
  popup.value!.close();
  trigger.value!.focus();
}

function toggled({ newState }: ToggleEvent): void {
  if (newState === "open") {
    calendar.value!.focus();
  }
}
</script>

<template>
  <div class="date" @focusout="popup?.focusLeft($event)">
    <span :id="`${id}-label`" @click="trigger!.focus()">{{ label }}</span>
    <button
      :id="`${id}-field`"
      ref="trigger"
      type="button"
      class="field"
      aria-haspopup="dialog"
      :aria-labelledby="`${id}-label ${id}-field`"
      :popovertarget="`${id}-popup`"
    >
      {{ text }}<AppIcon name="calendar" />
    </button>
    <!-- Keys in here are not shortcuts of the app. -->
    <FieldPopup
      :id="`${id}-popup`"
      ref="popup"
      :trigger="trigger"
      role="dialog"
      :aria-labelledby="`${id}-label`"
      @toggle="toggled($event as ToggleEvent)"
      @keydown.stop
    >
      <calendar-date
        ref="calendar"
        locale="en-GB"
        :value="model"
        :min="min"
        :max="max"
        @change="choose"
      >
        <AppIcon slot="previous" class="back" name="chevron" />
        <span slot="heading" class="heading">
          <calendar-select-month format-month="short"
            ><span slot="label" class="visually-hidden">Month</span></calendar-select-month
          >
          <calendar-select-year max-years="400"
            ><span slot="label" class="visually-hidden">Year</span></calendar-select-year
          >
        </span>
        <AppIcon slot="next" class="on" name="chevron" />
        <calendar-month></calendar-month>
      </calendar-date>
    </FieldPopup>
  </div>
</template>

<style scoped>
.date {
  display: grid;
  gap: var(--space-1);
}

.field {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.field .icon {
  color: var(--muted);
}

calendar-date {
  overflow-y: auto;
  width: 100%;
  padding: var(--space-2);
}

calendar-date::part(container) {
  gap: var(--space-1);
}

calendar-date::part(button) {
  width: var(--control);
  height: var(--control);
  border: 0;
  border-radius: var(--radius);
  background: none;
  color: inherit;
}

calendar-date::part(button):hover {
  background: var(--hover);
}

.back {
  transform: rotate(90deg);
}

.on {
  transform: rotate(-90deg);
}

.heading {
  display: flex;
  gap: var(--space-2);
  font: var(--type-field);
}

calendar-select-month::part(select),
calendar-select-year::part(select) {
  height: var(--control-small);
  padding: 0 var(--space-2);
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: var(--raised);
  color: inherit;
  font: var(--type-field);
}

calendar-month {
  --color-accent: var(--accent);
  --color-text-on-accent: var(--accent-ink);
  width: 100%;
}

/* The month can be chosen above. */
calendar-month::part(heading) {
  display: none;
}

calendar-month::part(th) {
  color: var(--muted);
  font: var(--type-caption);
}

calendar-month::part(button) {
  width: 100%;
  border-radius: var(--radius);
  font: var(--type-body);
}

calendar-month::part(today) {
  text-decoration: underline;
}
</style>
