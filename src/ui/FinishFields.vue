<script setup lang="ts">
import { computed } from "vue";
import {
  BORDERS,
  DATE_LOOKS,
  DATE_ORDERS,
  dateLook,
  finish,
  FIRST_DAY,
  isUndated,
  LAST_DAY,
  STAMPS,
} from "../finish";
import DateField from "./kit/DateField.vue";
import SelectField from "./kit/SelectField.vue";

const looks = computed(() =>
  DATE_LOOKS.filter(({ value }) => value !== "border" || finish.border !== "none"),
);
const look = computed({
  get: () => dateLook(finish),
  set: (value) => {
    finish.look = value;
  },
});
</script>

<template>
  <div class="pair">
    <SelectField v-model="finish.border" label="Border" :choices="BORDERS" />
    <SelectField v-model="finish.stamp" label="Date" :choices="STAMPS" />
    <template v-if="finish.stamp !== 'none'">
      <SelectField v-model="look" label="Look of the date" :choices="looks" />
      <SelectField
        v-if="look !== 'border'"
        v-model="finish.order"
        label="Order"
        :choices="DATE_ORDERS"
      />
    </template>
  </div>
  <DateField
    v-if="finish.stamp === 'own'"
    v-model="finish.ownDay"
    label="Day"
    :min="FIRST_DAY"
    :max="LAST_DAY"
  />
  <p v-if="isUndated" class="hint">
    Film Lab found no date in the file of the open photo. You can choose another day.
  </p>
</template>

<style scoped>
.pair {
  display: grid;
  gap: var(--space-4) var(--space-3);
  grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
}
</style>
