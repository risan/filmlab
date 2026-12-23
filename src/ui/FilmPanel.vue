<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from "vue";
import { FILM, shownControls } from "../controls";
import { DEFAULTS } from "../engine/settings";
import { FILM_GROUPS, filmCard, filmsByMaker, type FilmGroup } from "../films";
import { active, change, settings } from "../store";
import { clearSmall, drawSmall } from "./engine-host";
import MakerBadge from "./kit/MakerBadge.vue";
import SliderRow from "./kit/SliderRow.vue";

const group = ref<FilmGroup>("Popular");
const sections = computed(() => filmsByMaker(group.value));
const cards = computed(() => sections.value.flatMap((section) => section.films));
const chosen = computed(() => filmCard(settings.value.film));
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
  <section class="chosen" aria-labelledby="film-title">
    <MakerBadge :maker="chosen.maker" class="large" />
    <div>
      <h2 id="film-title">{{ chosen.fullName }}</h2>
      <p class="about">{{ chosen.about }}</p>
    </div>
  </section>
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
    <template v-for="section in sections" :key="section.maker ?? ''">
      <h3 v-if="section.maker" class="maker">{{ section.maker }}</h3>
      <button
        v-for="card in section.films"
        :key="card.id"
        type="button"
        class="film"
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
        <span class="name">
          <MakerBadge :maker="card.maker" />
          <span><span class="visually-hidden">{{ card.maker }}&nbsp;</span>{{ card.name }}</span>
        </span>
      </button>
    </template>
  </div>
  <div class="sliders">
    <SliderRow
      v-for="control in shownControls(FILM, settings)"
      :key="control.key"
      :control="control"
    />
  </div>
</template>

<style scoped>
.chosen {
  display: flex;
  gap: var(--space-3);
}

.large {
  --badge: 28px;
}

.about {
  margin-top: var(--space-half);
  color: var(--muted);
}

.groups {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  margin: var(--space-4) 0;
}

.group {
  min-height: var(--control-small);
  padding: 0 var(--space-3);
  border-radius: var(--radius-round);
  box-shadow: inset 0 0 0 1px var(--line);
  color: var(--muted);
  font: var(--type-caption);
  white-space: nowrap;
}

.group:hover {
  color: var(--ink);
}

.group[aria-pressed="true"] {
  background: var(--ink);
  box-shadow: none;
  color: var(--panel);
}

.films {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: var(--space-2);
}

.maker {
  grid-column: 1 / -1;
  font: var(--type-label);
}

.maker:not(:first-child) {
  margin-top: var(--space-2);
}

.film {
  /* Keeps the hidden name of the maker inside. Otherwise it makes the page as wide as the whole row. */
  position: relative;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-radius: var(--radius);
  background: var(--raised);
  text-align: left;
}

.film:hover {
  background: var(--hover);
}

.film canvas {
  width: 100%;
  aspect-ratio: 3 / 2;
  object-fit: cover;
  background: var(--track);
}

.name {
  display: flex;
  flex: 1;
  gap: var(--space-1);
  padding: var(--space-2);
  font: var(--type-caption);
  font-stretch: 80%;
  font-weight: 550;
}

.film[aria-pressed="true"] {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}

.sliders {
  display: grid;
  gap: var(--space-3);
  margin-top: var(--space-5);
}

@media (max-width: 899px) {
  .chosen {
    align-items: center;
  }

  .about,
  .maker {
    display: none;
  }

  .large {
    --badge: 20px;
  }

  h2 {
    font: var(--type-title);
  }

  /* One row each, to swipe through. */
  .groups,
  .films {
    display: flex;
    flex-wrap: nowrap;
    overflow-x: auto;
    margin: 0 calc(-1 * var(--space-4));
    padding: var(--space-1) var(--space-4);
    scrollbar-width: none;
  }

  .groups {
    margin-block: var(--space-1);
  }

  .group {
    flex: none;
  }

  .film {
    flex: 0 0 104px;
  }

  .sliders {
    margin-top: var(--space-3);
  }
}
</style>
