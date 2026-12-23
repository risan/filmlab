<script setup lang="ts">
import { nextTick, useTemplateRef, watch } from "vue";
import { filmCard } from "../films";
import { activeId, photos, removePhoto, settingsOf } from "../store";
import AppIcon from "./kit/AppIcon.vue";
import RollFrame from "./RollFrame.vue";

const roll = useTemplateRef<HTMLElement>("roll");

/** Keys and undo can open a photo that is outside of the visible part. */
watch(activeId, async () => {
  await nextTick();
  roll.value?.querySelector(".active")?.scrollIntoView({ block: "nearest", inline: "nearest" });
});
</script>

<template>
  <nav ref="roll" class="roll" aria-label="Photos">
    <ol>
      <li
        v-for="(photo, index) in photos"
        :key="photo.id"
        :class="{ active: photo.id === activeId }"
      >
        <button
          type="button"
          class="frame"
          :aria-label="`Photo ${index + 1}, ${photo.file.name}`"
          :aria-current="photo.id === activeId ? 'true' : undefined"
          @click="activeId = photo.id"
        >
          <RollFrame :photo="photo" />
          <span v-if="photo.failed" class="failed">Not readable</span>
        </button>
        <span class="print" aria-hidden="true">
          <b>{{ index + 1 }}</b><span>{{ filmCard(settingsOf(photo).film).name }}</span>
        </span>
        <button
          type="button"
          class="remove"
          :aria-label="`Remove ${photo.file.name}`"
          @click="removePhoto(photo.id)"
        >
          <AppIcon name="close" />
        </button>
      </li>
    </ol>
  </nav>
</template>

<style scoped>
.roll {
  overflow-x: auto;
  background: var(--strip);
  scrollbar-color: var(--track) var(--strip);
  scrollbar-width: thin;
}

ol {
  display: flex;
  gap: var(--space-2);
  width: max-content;
  min-width: 100%;
  margin: 0;
  padding: var(--space-4) var(--space-4) 0;
  /* The holes along the edge of 35mm film. */
  background: linear-gradient(90deg, var(--strip-hole) 8px, #0000 0) 4px 5px / 16px 6px repeat-x;
  list-style: none;
}

li {
  position: relative;
}

.frame {
  display: block;
  position: relative;
  height: 64px;
  border-radius: var(--space-half);
}

.active .frame {
  outline: 2px solid var(--brand);
  outline-offset: 1px;
}

.failed {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  color: var(--on-photo);
  font: var(--type-micro);
}

/* The numbers and names that makers expose on the edge of a film. */
.print {
  display: flex;
  gap: var(--space-1);
  padding: var(--space-1) 0;
  contain: inline-size;
  color: var(--brand-light);
  font: var(--type-micro);
  font-stretch: 80%;
  white-space: nowrap;
}

.print span {
  overflow: hidden;
  text-overflow: ellipsis;
}

.remove {
  --icon: 14px;
  position: absolute;
  top: var(--space-1);
  right: var(--space-1);
  display: grid;
  width: var(--space-6);
  height: var(--space-6);
  place-items: center;
  border-radius: var(--radius-round);
  background: var(--photo-shade);
  color: var(--on-photo);
  opacity: 0;
}

li:hover .remove,
li.active .remove,
.remove:focus-visible {
  opacity: 1;
}

@media (max-width: 899px) {
  .frame {
    height: 48px;
  }
}
</style>
