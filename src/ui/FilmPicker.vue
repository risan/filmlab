<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from "vue";
import { DEFAULTS } from "../engine/settings";
import { FILM_GROUPS, filmCard, filmsIn, type FilmGroup } from "../films";
import { active, change, settings } from "../store";
import { clearSmall, drawSmall } from "./engine-host";

const group = ref<FilmGroup>("Popular");
const cards = computed(() => filmsIn(group.value));
const canvases = useTemplateRef<HTMLCanvasElement[]>("canvases");
let turn = 0;

/** A preset or an undone step can bring a film from another group. */
watch(
  () => settings.value.film,
  (id) => {
    if (!cards.value.some((card) => card.id === id)) {
      group.value = filmCard(id).group;
    }
  },
  { immediate: true },
);

/** Shows the open photo on every film. Runs again when the photo or the list changes. */
watch(
  [() => active.value?.thumbnail, cards, canvases],
  async ([thumbnail]) => {
    const mine = ++turn;

    const photo = active.value?.id;
    const outdated = (canvases.value ?? []).filter(
      (canvas) => !thumbnail || canvas.dataset.shown !== photo,
    );

    for (const canvas of outdated) {
      clearSmall(canvas);
      canvas.dataset.shown = "";
    }

    for (const canvas of thumbnail ? outdated : []) {
      const settings = { ...DEFAULTS, film: canvas.dataset.film! };

      if (await drawSmall(canvas, thumbnail!, settings, 1, () => mine === turn)) {
        canvas.dataset.shown = photo;
      }

      if (mine !== turn) {
        return;
      }
    }
  },
  { immediate: true, flush: "post" },
);
</script>

<template>
  <section aria-labelledby="film-title">
    <h2 id="film-title">{{ filmCard(settings.film).fullName }}</h2>
    <p class="about">{{ filmCard(settings.film).about }}</p>
    <div class="groups" role="group" aria-label="Kind of film">
      <button
        v-for="name in FILM_GROUPS"
        :key="name"
        type="button"
        class="group"
        :aria-pressed="group === name"
        @click="group = name"
      >
        {{ name }}
      </button>
    </div>
    <div class="films" role="group" aria-label="Film">
      <button
        v-for="card in cards"
        :key="card.id"
        type="button"
        class="film"
        :style="{ '--film': card.color }"
        :aria-pressed="settings.film === card.id"
        @click="change({ film: card.id })"
      >
        <canvas
          ref="canvases"
          :data-film="card.id"
          width="3"
          height="2"
          aria-hidden="true"
        ></canvas>
        <span class="name">{{ card.name }}</span>
      </button>
    </div>
  </section>
</template>

<style scoped>
h2 {
  font-size: 20px;
  font-weight: 650;
  line-height: 1.2;
}

.about {
  margin: 4px 0 12px;
  color: var(--muted);
}

.films {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
}

.film {
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-radius: 6px;
  background: var(--raised);
  box-shadow: inset 0 0 0 1px var(--line);
  text-align: left;
}

.film canvas {
  width: 100%;
  aspect-ratio: 3 / 2;
  object-fit: cover;
  background: var(--track);
}

.name {
  flex: 1;
  padding: 5px 6px 6px;
  border-top: 4px solid var(--film);
  font-size: 12.5px;
  font-stretch: 85%;
  font-weight: 550;
  line-height: 1.2;
}

.film[aria-pressed="true"] {
  outline: 2px solid var(--ink);
  outline-offset: 1px;
}

.film[aria-pressed="true"] .name {
  background: var(--ink);
  color: var(--panel);
}

.groups {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 12px;
}

.group {
  min-height: 32px;
  padding: 0 10px;
  border-radius: 6px;
  box-shadow: inset 0 0 0 1px var(--line);
  color: var(--muted);
  font-size: 13px;
  white-space: nowrap;
}

.group[aria-pressed="true"] {
  background: var(--raised);
  box-shadow: inset 0 0 0 1px var(--ink);
  color: var(--ink);
}

@media (max-width: 899px) {
  .about {
    display: none;
  }

  h2 {
    margin-bottom: 8px;
    font-size: 16px;
  }

  .groups,
  .films {
    display: flex;
    flex-wrap: nowrap;
    overflow-x: auto;
    margin: 0 -16px;
    padding: 3px 16px;
    scrollbar-width: none;
  }

  .groups {
    margin-bottom: 6px;
  }

  .group {
    flex: none;
  }

  .film {
    flex: 0 0 92px;
  }
}
</style>
