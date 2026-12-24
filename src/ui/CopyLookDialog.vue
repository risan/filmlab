<script setup lang="ts">
import { computed, ref, useTemplateRef } from "vue";
import { filmCard } from "../films";
import { active, activeId, copyLook, photos, settings, settingsOf } from "../store";
import AppIcon from "./kit/AppIcon.vue";
import RollFrame from "./RollFrame.vue";

const dialog = useTemplateRef<HTMLDialogElement>("dialog");
/** The pictures only exist while the window is open. */
const isOpen = ref(false);
const chosen = ref(new Set<string>());
/** With their numbers from the roll, because photos can have the same name. */
const others = computed(() =>
  photos.value
    .map((photo, index) => ({ photo, name: `${index + 1}, ${photo.file.name}` }))
    .filter(({ photo }) => photo.id !== activeId.value),
);
const hasAll = computed(() => chosen.value.size === others.value.length);

function open(): void {
  chosen.value = new Set();
  isOpen.value = true;
  dialog.value!.showModal();
}

function toggle(id: string): void {
  if (!chosen.value.delete(id)) {
    chosen.value.add(id);
  }
}

function toggleAll(): void {
  chosen.value = new Set(hasAll.value ? [] : others.value.map(({ photo }) => photo.id));
}

/** The message, and the photos in the roll, would be behind this window. */
function copy(): void {
  dialog.value!.close();
  copyLook(chosen.value);
}

defineExpose({ open });
</script>

<template>
  <dialog ref="dialog" aria-labelledby="copy-look-title" @close="isOpen = false">
    <h2 id="copy-look-title">Copy this look</h2>
    <form v-if="isOpen && active" @submit.prevent="copy">
      <p>
        The film ({{ filmCard(settings.film).name }}) and all sliders of {{ active.file.name }} go
        to the photos that you choose. Their crops stay as they are.
      </p>
      <button type="button" class="link" :disabled="others.length === 0" @click="toggleAll">
        <AppIcon name="check" />{{ hasAll ? "Choose none" : "Choose all" }}
      </button>
      <ul>
        <li v-for="{ photo, name } in others" :key="photo.id">
          <label>
            <input
              type="checkbox"
              :checked="chosen.has(photo.id)"
              :aria-label="`Photo ${name}`"
              @change="toggle(photo.id)"
            />
            <span class="picture"><RollFrame :photo="photo" /></span>
            <span class="name">{{ name }}</span>
            <span class="film">{{ filmCard(settingsOf(photo).film).name }}</span>
          </label>
        </li>
      </ul>
      <div class="actions">
        <button type="button" class="button" @click="dialog!.close()">Cancel</button>
        <button type="submit" class="button primary" :disabled="chosen.size === 0">
          <AppIcon name="copy" />
          {{ chosen.size === 1 ? "Copy to 1 photo" : `Copy to ${chosen.size} photos` }}
        </button>
      </div>
    </form>
  </dialog>
</template>

<style scoped>
form {
  display: grid;
  gap: var(--space-3);
  margin-top: var(--space-3);
}

p {
  overflow-wrap: anywhere;
}

.link {
  justify-self: start;
}

ul {
  display: grid;
  gap: var(--space-3);
  margin: 0;
  padding: 0;
  list-style: none;
  grid-template-columns: repeat(auto-fill, minmax(112px, 1fr));
}

label {
  position: relative;
  display: grid;
  min-width: 0;
  cursor: pointer;
}

input {
  position: absolute;
  z-index: 1;
  top: var(--space-2);
  left: var(--space-2);
  width: var(--space-5);
  height: var(--space-5);
  margin: 0;
  accent-color: var(--accent);
}

.picture {
  aspect-ratio: 3 / 2;
  overflow: hidden;
  margin-bottom: var(--space-1);
  border-radius: var(--space-half);
  background: var(--strip-edge);
}

:checked + .picture {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}

.name,
.film {
  overflow: hidden;
  font: var(--type-caption);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.film {
  color: var(--muted);
}

/* Stays in sight below a long list, and above the boxes to tick. */
.actions {
  position: sticky;
  z-index: 2;
  bottom: calc(-1 * var(--space-6));
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: var(--space-2);
  padding: var(--space-3) 0;
  background: var(--panel);
}
</style>
