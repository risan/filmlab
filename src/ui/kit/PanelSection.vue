<script setup lang="ts">
import AppIcon from "./AppIcon.vue";

defineProps<{ title: string; about?: string; changed?: boolean; open?: boolean }>();
defineEmits<{ reset: [] }>();
</script>

<template>
  <details :open="open">
    <summary>
      {{ title }}
      <span v-if="changed" class="changed"><span class="visually-hidden">Changed</span></span>
      <AppIcon name="chevron" />
    </summary>
    <div class="content">
      <p v-if="about" class="hint">{{ about }}</p>
      <slot></slot>
      <button v-if="changed" type="button" class="link reset" @click="$emit('reset')">
        <AppIcon name="reset" />Reset {{ title.toLowerCase() }}
      </button>
    </div>
  </details>
</template>

<style scoped>
details {
  border-top: 1px solid var(--line);
}

summary {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-height: calc(var(--control) + var(--space-1));
  font: var(--type-label);
  cursor: pointer;
  list-style: none;
}

summary::-webkit-details-marker {
  display: none;
}

summary .icon {
  margin-left: auto;
  color: var(--muted);
}

details[open] > summary .icon {
  transform: rotate(180deg);
}

.changed {
  position: relative;
  width: var(--space-2);
  height: var(--space-2);
  border-radius: var(--radius-round);
  background: var(--accent);
}

.content {
  display: grid;
  gap: var(--space-3);
  padding: var(--space-1) 0 var(--space-4);
}

.reset {
  --icon: 16px;
  justify-self: start;
}
</style>
