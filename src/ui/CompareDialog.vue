<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, toRaw, useTemplateRef } from "vue";
import { framing, WHOLE } from "../engine/crop";
import { FILM_CARDS, filmCard, filmsIn, MAKERS } from "../films";
import { active, change, favourites, settings } from "../store";
import ComparePicture from "./ComparePicture.vue";
import { engine, photoSize } from "./engine-host";
import AppIcon from "./kit/AppIcon.vue";
import SelectField from "./kit/SelectField.vue";
import { pictureGrid, type Size } from "./picture-grid";

const GAP = 16;
/** More pictures would be as small as those on the list. */
const smallScreen = window.matchMedia("(max-width: 899px)");

const dialog = useTemplateRef<HTMLDialogElement>("dialog");
const grid = useTemplateRef<HTMLElement>("grid");
/** The pictures only exist while the window is open. */
const isOpen = ref(false);
const most = ref(4);
/** Each keeps its place and its `id` when it gets another film. They stay for the next time. */
const chosen = ref<{ id: number; film: string }[]>([]);
const area = ref<Size>({ width: 0, height: 0 });
/** Height of a field or button, and how much larger than usual the text of this browser is. */
const control = ref(0);
const textScale = ref(1);
let nextId = 0;

const choices = MAKERS.flatMap((maker) =>
  FILM_CARDS.filter((card) => card.maker === maker).map((card) => ({
    value: card.id,
    name: card.name,
    group: maker,
    maker,
  })),
);
/** The same film twice would be no comparison. */
const choicesFor = (film: string) =>
  choices.filter(
    ({ value }) => value === film || !chosen.value.some((other) => other.film === value),
  );

/** Without enough room for the field next to its buttons, they get a line of their own. */
const isStacked = (width: number) =>
  width < 160 + 80 * textScale.value + (chosen.value.length > 2 ? 60 : 0);
const layout = computed(() =>
  pictureGrid(
    chosen.value.length,
    area.value,
    photoSize.value
      ? framing(active.value?.crop ?? WHOLE, photoSize.value)
      : { width: 3, height: 2 },
    GAP,
    (width) => (8 + control.value) * (isStacked(width) ? 2 : 1),
    // Enough to tell Portra 160 from Portra 800.
    80 + 80 * textScale.value,
  ),
);

const cellWidth = computed(
  () => (area.value.width - GAP * (layout.value.columns - 1)) / layout.value.columns,
);

const resizing = new ResizeObserver(([entry]) => {
  if (entry!.contentRect.width > 0) {
    area.value = { width: entry!.contentRect.width, height: entry!.contentRect.height };
    control.value = grid.value!.querySelector<HTMLElement>(".select")!.offsetHeight;
    textScale.value = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) / 16;
  }
});

function matchScreen(): void {
  most.value = smallScreen.matches ? 2 : 4;
  chosen.value = chosen.value.slice(0, most.value);
}

/** A film that is not there yet: a favourite if possible, or else a popular one. */
function add(): void {
  const films = [...favourites.value, ...filmsIn("Popular").map(({ id }) => id)];
  const film = films.find((id) => !chosen.value.some((other) => other.film === id))!;
  chosen.value = [...chosen.value, { id: nextId++, film }];
}

async function open(): Promise<void> {
  const { film } = settings.value;
  const others = chosen.value.filter((other) => other.film !== film);
  chosen.value = [{ id: nextId++, film }, ...others].slice(0, most.value);

  if (chosen.value.length < 2) {
    add();
  }

  isOpen.value = true;
  dialog.value!.showModal();
  await nextTick();
  resizing.observe(grid.value!);
}

/** The browser says it a moment later. The window can be open again by then. */
function closed(): void {
  if (!dialog.value!.open) {
    resizing.disconnect();
    isOpen.value = false;
  }
}

function use(film: string): void {
  dialog.value!.close();

  if (!change({ film })) {
    // It was chosen before, but the large picture may still be waiting for it after an error.
    engine.value?.update(toRaw(settings.value), false);
  }
}

const actionFor = (film: string) => (film === settings.value.film ? "Keep" : "Use");

onMounted(() => {
  matchScreen();
  smallScreen.addEventListener("change", matchScreen);
});

onBeforeUnmount(() => {
  smallScreen.removeEventListener("change", matchScreen);
  resizing.disconnect();
});

defineExpose({ open });
</script>

<template>
  <dialog ref="dialog" aria-labelledby="compare-title" @close="closed">
    <header>
      <h2 id="compare-title">Compare films</h2>
      <button v-if="chosen.length < most" type="button" class="link" @click="add">
        <AppIcon name="add" />Add a film
      </button>
      <button type="button" class="icon-button close" aria-label="Close" @click="dialog!.close()">
        <AppIcon name="close" />
      </button>
    </header>
    <div
      v-if="isOpen"
      ref="grid"
      class="grid"
      :style="{ gridTemplateColumns: `repeat(${layout.columns}, minmax(0, 1fr))` }"
    >
      <section
        v-for="(item, index) in chosen"
        :key="item.id"
        :aria-label="filmCard(item.film).fullName"
      >
        <ComparePicture
          :film="item.film"
          :width="layout.width"
          :height="layout.height"
          @choose="use(item.film)"
        />
        <div class="bar" :class="{ stacked: isStacked(cellWidth) }">
          <SelectField
            v-model="item.film"
            :label="`Film ${index + 1}`"
            :choices="choicesFor(item.film)"
            hide-label
            searchable
          />
          <button
            type="button"
            class="button"
            :aria-label="`${actionFor(item.film)} ${filmCard(item.film).fullName}`"
            @click="use(item.film)"
          >
            {{ actionFor(item.film) }}
          </button>
          <button
            v-if="chosen.length > 2"
            type="button"
            class="icon-button"
            :aria-label="`Remove ${filmCard(item.film).fullName}`"
            @click="chosen = chosen.filter(({ id }) => id !== item.id)"
          >
            <AppIcon name="close" />
          </button>
        </div>
      </section>
    </div>
  </dialog>
</template>

<style scoped>
dialog {
  width: calc(100vw - 2 * var(--space-4));
  height: calc(100dvh - 2 * var(--space-4));
  padding: var(--space-4);
}

dialog[open] {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

header {
  display: flex;
  align-items: center;
  gap: var(--space-4);
}

.close {
  margin-left: auto;
}

.grid {
  display: grid;
  flex: 1;
  align-content: safe center;
  gap: var(--space-4);
  min-height: 0;
}

section {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-2);
  min-width: 0;
}

.bar {
  display: flex;
  justify-content: center;
  justify-self: center;
  gap: var(--space-2);
  width: 100%;
  max-width: 480px;
}

.bar .select {
  flex: 1;
  min-width: 0;
}

.stacked {
  flex-wrap: wrap;
}

.stacked .select {
  flex-basis: 100%;
}

/* More room for the pictures, also with large text. */
@media (max-width: 899px) {
  h2 {
    font: var(--type-title);
  }
}
</style>
