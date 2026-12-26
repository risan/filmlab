<script setup lang="ts">
import { computed, ref, toRaw, useTemplateRef, watch } from "vue";
import { FILM, shownControls } from "../controls";
import { DEFAULTS } from "../engine/settings";
import { filmInfo } from "../engine/stocks";
import { FILM_GROUPS, filmCard, filmPath, filmsByMaker, type FilmGroup } from "../films";
import { active, change, dragging, favourites, settings, toggleFavourite } from "../store";
import CompareDialog from "./CompareDialog.vue";
import { clearSmall, drawSmall, photoSize, restored } from "./engine-host";
import AppIcon from "./kit/AppIcon.vue";
import GroupIcon from "./kit/GroupIcon.vue";
import MakerBadge from "./kit/MakerBadge.vue";
import SliderRow from "./kit/SliderRow.vue";

const group = ref<FilmGroup>("Popular");
/** Taken off the list just now. They stay until another kind is opened, so a wrong press can be taken back. */
const removed = new Set<string>();
/** The favourites on the list, together with those. */
const kept = ref<string[]>([]);
const sections = computed(() => filmsByMaker(group.value, kept.value));
const cards = computed(() => sections.value.flatMap((section) => section.films));
const chosen = computed(() => filmCard(settings.value.film));
const compareDialog = useTemplateRef("compareDialog");
const canvases = useTemplateRef<HTMLCanvasElement[]>("canvases");
/** On a small picture, a finger would press the heart by accident. There it is only a mark. */
const canHover = matchMedia("(hover: hover)").matches;
let turn = 0;

const isFavourite = (id: string) => favourites.value.includes(id);

watch(
  [group, favourites],
  ([name], [before]) => {
    if (name !== before) {
      removed.clear();
    }

    const stay = kept.value.filter((id) => removed.has(id) || isFavourite(id));
    kept.value = [...new Set([...stay, ...favourites.value])];
  },
  { immediate: true },
);

function toggle(id: string): void {
  if (isFavourite(id)) {
    removed.add(id);
  } else {
    removed.delete(id);
  }

  toggleFavourite(id);
}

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
  [() => active.value?.thumbnail, cards, canvases, () => active.value?.crop, dragging, restored],
  async ([thumbnail]) => {
    const mine = ++turn;

    // A crop changes many times on its way.
    if (dragging.value) {
      return;
    }

    const crop = toRaw(active.value?.crop);
    const photo = `${active.value?.id} ${JSON.stringify(crop)}`;
    const outdated = (canvases.value ?? []).filter(
      (canvas) => !thumbnail || canvas.dataset.shown !== photo,
    );

    for (const canvas of outdated) {
      clearSmall(canvas);
      canvas.dataset.shown = "";
    }

    for (const canvas of thumbnail ? outdated : []) {
      const settings = { ...DEFAULTS, film: canvas.dataset.film! };

      if (await drawSmall(canvas, thumbnail!, settings, 1, () => mine === turn, crop)) {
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
      <p class="about">
        {{ chosen.about }}
        <a :href="filmPath(chosen)" target="_blank" rel="noopener"
          >About this {{ filmInfo(chosen.id).type === "digital" ? "camera" : "film" }}</a
        >
      </p>
    </div>
    <button
      type="button"
      class="icon-button small tip-left favourite"
      aria-label="Favourite"
      :data-tip="isFavourite(chosen.id) ? 'Remove from favourites' : 'Add to favourites'"
      :aria-pressed="isFavourite(chosen.id)"
      @click="toggle(chosen.id)"
    >
      <AppIcon name="heart" />
    </button>
    <button
      type="button"
      class="link compare"
      aria-label="Compare films"
      :disabled="!photoSize"
      @click="compareDialog!.open()"
    >
      <AppIcon name="films" /><span class="word">Compare<span class="more"> films</span></span>
    </button>
  </section>
  <div class="groups" role="group" aria-label="Kind of film">
    <button
      v-for="name in FILM_GROUPS"
      :key="name"
      type="button"
      class="chip"
      :aria-pressed="group === name"
      @click="group = name"
    >
      <GroupIcon :group="name" />{{ name }}
    </button>
  </div>
  <p v-if="cards.length === 0" class="empty">
    No favourites yet. Choose a film and press the heart next to its name. Your browser remembers
    it.
  </p>
  <div v-else class="films" role="group" aria-label="Film">
    <template v-for="section in sections" :key="section.maker ?? ''">
      <h3 v-if="section.maker" class="maker">{{ section.maker }}</h3>
      <div v-for="card in section.films" :key="card.id" class="card">
        <button
          type="button"
          class="film"
          :aria-label="card.fullName"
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
            <span>{{ card.name }}</span>
          </span>
        </button>
        <button
          v-if="canHover"
          type="button"
          class="heart favourite"
          :aria-label="`Favourite: ${card.fullName}`"
          :aria-pressed="isFavourite(card.id)"
          @click="toggle(card.id)"
        >
          <AppIcon name="heart" />
        </button>
        <span
          v-else-if="isFavourite(card.id)"
          class="heart favourite on"
          role="img"
          :aria-label="`Favourite: ${card.fullName}`"
        >
          <AppIcon name="heart" />
        </span>
      </div>
    </template>
  </div>
  <div class="sliders">
    <SliderRow
      v-for="control in shownControls(FILM, settings)"
      :key="control.key"
      :control="control"
    />
  </div>
  <CompareDialog ref="compareDialog" />
</template>

<style scoped>
.chosen {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
}

.chosen > div {
  flex: 1;
  min-width: 0;
}

/* On a line of its own. */
.compare {
  margin-right: 50%;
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

.groups .chip {
  padding: 0 var(--space-2);
  font: var(--type-caption);
}

.favourite.small {
  flex: none;
  margin-left: auto;
}

.favourite:is(.on, [aria-pressed="true"]) {
  color: var(--layer-red);
}

.favourite:is(.on, [aria-pressed="true"]) :deep(path) {
  fill: currentColor;
}

.empty {
  color: var(--muted);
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

.card {
  position: relative;
  display: grid;
}

.heart {
  --icon: 16px;
  position: absolute;
  top: var(--space-1);
  right: var(--space-1);
  display: grid;
  width: var(--space-6);
  height: var(--space-6);
  place-items: center;
  border-radius: var(--radius-round);
  /* Not transparent, so that the heart can be seen on every photo. */
  background: var(--strip);
  color: var(--on-photo);
  opacity: 0;
}

/* Pressing the mark chooses the film under it. */
.heart.on {
  pointer-events: none;
}

.heart:is(.on, [aria-pressed="true"], :focus-visible),
.card:hover .heart {
  opacity: 1;
}

.film {
  display: flex;
  flex-direction: column;
  min-width: 0;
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
  .maker,
  .more {
    display: none;
  }

  .chosen {
    flex-wrap: nowrap;
  }

  .compare {
    flex: none;
    order: 1;
    margin-right: 0;
  }

  .chosen .favourite {
    order: 2;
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

  .groups .chip {
    flex: none;
  }

  .card {
    flex: 0 0 104px;
  }

  .sliders {
    margin-top: var(--space-3);
  }
}

/* Only the icon, where the name of the film needs the room. */
@media (max-width: 899px) {
  .chosen {
    gap: var(--space-2);
    container-type: inline-size;
  }

  h2 {
    overflow-wrap: anywhere;
  }

  @container (max-width: 21.5rem) {
    .compare {
      justify-content: center;
      width: var(--control-small);
    }

    .compare .word {
      display: none;
    }
  }
}
</style>
