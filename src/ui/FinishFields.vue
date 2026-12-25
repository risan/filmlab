<script setup lang="ts">
import { BORDERS, finish, isUndated, STAMPS } from "../finish";
import SelectField from "./kit/SelectField.vue";
</script>

<template>
  <div class="pair">
    <SelectField v-model="finish.border" label="Border" :choices="BORDERS" />
    <SelectField v-model="finish.stamp" label="Date in the corner" :choices="STAMPS" />
  </div>
  <label v-if="finish.stamp === 'own'">
    Day
    <input
      v-model="finish.ownDay"
      class="field"
      type="date"
      required
      min="1900-01-01"
      max="2099-12-31"
    />
  </label>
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

label {
  display: grid;
  gap: var(--space-1);
}
</style>
