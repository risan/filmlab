<script setup lang="ts">
import { computed, nextTick, useTemplateRef, watch } from "vue";
import { filmCard } from "../films";
import { activeId, photos, removeAllPhotos, removePhoto, settingsOf } from "../store";
import AppIcon from "./kit/AppIcon.vue";
import RollFrame from "./RollFrame.vue";

const roll = useTemplateRef<HTMLElement>("roll");
const ownPhotos = computed(() => photos.value.filter((photo) => !photo.sample).length);

/** Keys and undo can open a photo that is outside of the visible part, also while the roll is hidden. */
watch(
  activeId,
  async () => {
    await nextTick();
    roll.value?.querySelector(".active")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  },
  { immediate: true },
);
</script>

<template>
  <nav ref="roll" class="roll" aria-label="Photos">
    <div class="strip">
      <svg class="holes" aria-hidden="true">
        <pattern id="holes" width="15" height="100%" patternUnits="userSpaceOnUse">
          <rect x="4.5" y="4" width="6" height="8" rx="1.5" />
        </pattern>
        <pattern id="small-holes" width="10" height="100%" patternUnits="userSpaceOnUse">
          <rect x="3" y="3" width="4" height="6" rx="1" />
        </pattern>
        <rect class="row" width="100%" height="100%" />
      </svg>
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
            <b>{{ index + 1 }}</b><i></i><span>{{ filmCard(settingsOf(photo).film).name }}</span>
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
        <li v-if="ownPhotos > 1" class="all">
          <button type="button" class="remove-all" @click="removeAllPhotos">
            <AppIcon name="trash" />Remove all
          </button>
        </li>
      </ol>
      <svg class="holes" aria-hidden="true">
        <rect class="row" width="100%" height="100%" />
      </svg>
    </div>
  </nav>
</template>

<style scoped>
/*
 * A strip of 35mm film, three pixels for each millimetre, or two on a phone: 36 by 24 for the picture, and eight holes
 * for each frame with its gap. Only the row with the names is added.
 */
.roll {
  --frame-width: 108px;
  --frame-height: 72px;
  overflow-x: auto;
  background: var(--strip);
  scrollbar-color: var(--track) var(--strip);
  scrollbar-width: thin;
}

.strip {
  width: max-content;
  min-width: 100%;
}

.holes {
  display: block;
  width: 100%;
  height: var(--space-4);
  fill: var(--strip-hole);
}

.row {
  fill: url("#holes");
}

ol {
  display: flex;
  gap: var(--space-3);
  margin: 0;
  padding: 0 var(--space-3);
  list-style: none;
}

li {
  position: relative;
  width: var(--frame-width);
}

.frame {
  display: block;
  position: relative;
  width: 100%;
  height: var(--frame-height);
  border-radius: var(--space-half);
  background: var(--strip-edge);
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
  align-items: center;
  gap: var(--space-1);
  padding-top: var(--space-1);
  color: var(--brand-light);
  font: var(--type-micro);
  font-stretch: 80%;
  text-transform: uppercase;
  white-space: nowrap;
}

/* The small arrow next to each number. */
.print i {
  flex: none;
  border: 3px solid #0000;
  border-right: 0;
  border-left: 5px solid var(--brand-light);
}

.print span {
  overflow: hidden;
  text-overflow: ellipsis;
}

.remove {
  --icon: 16px;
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

.remove-all {
  display: grid;
  width: 100%;
  height: var(--frame-height);
  place-content: center;
  justify-items: center;
  gap: var(--space-1);
  border-radius: var(--space-half);
  color: var(--on-photo);
  font: var(--type-micro);
}

.remove-all:hover {
  background: var(--strip-hole);
}

li:hover .remove,
li.active .remove,
.remove:focus-visible {
  opacity: 1;
}

/* A large phone on its side is wider than 899 pixels. */
@media (max-width: 899px), (max-height: 500px) {
  .roll {
    --frame-width: 72px;
    --frame-height: 48px;
  }

  .holes {
    height: var(--space-3);
  }

  .row {
    fill: url("#small-holes");
  }

  ol {
    padding: 0 var(--space-2);
    gap: var(--space-2);
  }
}

/* The photo needs the room more, and also shows the name of its film. */
@media (max-width: 899px) and (max-height: 700px), (max-height: 500px) {
  .print {
    display: none;
  }
}
</style>
