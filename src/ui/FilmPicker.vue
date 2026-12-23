<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from "vue";
import { DEFAULTS } from "../engine/settings";
import { filmCard, FILM_CARDS } from "../films";
import { active, change, settings } from "../store";
import { drawSmall } from "./engine-host";

const showAll = ref(!filmCard(settings.value.film).popular);
const cards = computed(() =>
  showAll.value ? FILM_CARDS : FILM_CARDS.filter((card) => card.popular),
);
const canvases = useTemplateRef<HTMLCanvasElement[]>("canvases");
let turn = 0;

/** Shows the open photo on every film. Runs again when the photo or the list changes. */
watch(
  [() => active.value?.thumbnail, cards, canvases],
  async ([thumbnail]) => {
    const mine = ++turn;

    if (!thumbnail) {
      // Never leave pictures of a photo that was removed, or of the one before.
      for (const canvas of canvases.value ?? []) {
        canvas.width = 3;
        canvas.height = 2;
        canvas.dataset.shown = "";
      }

      return;
    }

    for (const canvas of canvases.value ?? []) {
      if (mine !== turn) {
        return;
      }

      const film = canvas.dataset.film!;
      const key = `${active.value?.id}/${film}`;

      if (canvas.dataset.shown !== key) {
        const wanted = () => mine === turn;

        if (await drawSmall(canvas, thumbnail, { ...DEFAULTS, film }, 1, wanted)) {
          canvas.dataset.shown = key;
        }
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
    <button type="button" class="more" @click="showAll = !showAll">
      {{ showAll ? "Show popular films only" : `Show all ${FILM_CARDS.length} films` }}
    </button>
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

.more {
  min-height: 36px;
  margin-top: 4px;
  color: var(--muted);
  text-decoration: underline;
}

@media (max-width: 899px) {
  .about {
    display: none;
  }

  h2 {
    margin-bottom: 8px;
    font-size: 16px;
  }

  .films {
    display: flex;
    overflow-x: auto;
    margin: 0 -16px;
    padding: 3px 16px;
    scrollbar-width: none;
  }

  .film {
    flex: 0 0 92px;
  }
}
</style>
