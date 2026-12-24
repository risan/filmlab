<script setup lang="ts">
import AppIcon from "./AppIcon.vue";
import type { IconName } from "./icons";

defineProps<{
  title: string;
  icon: IconName;
  about?: string;
  changed?: boolean;
  open?: boolean;
}>();
defineEmits<{ reset: [] }>();
</script>

<template>
  <details :open="open">
    <summary>
      <AppIcon :name="icon" />{{ title }}
      <span v-if="changed" class="changed"><span class="visually-hidden">Changed</span></span>
      <AppIcon name="chevron" class="arrow" />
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
  color: var(--muted);
}

summary:hover .icon,
details[open] > summary .icon {
  color: var(--ink);
}

summary .arrow {
  --icon: 16px;
  margin-left: auto;
}

details[open] > summary .arrow {
  transform: rotate(180deg);
}

.changed {
  position: relative;
  width: var(--space-2);
  height: var(--space-2);
  border-radius: var(--radius-round);
  background: var(--accent);
}

/*
 * A grid row can grow to a height that nobody has to know. Browsers without this part open the section at once. It
 * reaches into the space at both sides, so the ring around a slider is not cut off.
 */
details::details-content {
  display: grid;
  margin: 0 calc(-1 * var(--space-2));
  overflow: clip;
  padding: 0 var(--space-2);
  grid-template-rows: 0fr;
}

details[open]::details-content {
  grid-template-rows: 1fr;
}

.content {
  display: grid;
  min-height: 0;
  grid-template-columns: minmax(0, 1fr);
  align-content: start;
  gap: var(--space-3);
}

/* Next to the photo on a small phone, not all choices fit in one row. */
.content :deep(.segments) {
  flex-wrap: wrap;
}

.content::before,
.content::after {
  content: "";
}

.content::after {
  height: var(--space-1);
}

.reset {
  --icon: 16px;
  justify-self: start;
}

@media (prefers-reduced-motion: no-preference) {
  .arrow {
    transition: transform var(--quick);
  }

  details::details-content {
    opacity: 0;
    transition:
      grid-template-rows var(--quick),
      opacity var(--quick),
      content-visibility var(--quick) allow-discrete;
  }

  details[open]::details-content {
    opacity: 1;
  }
}
</style>
