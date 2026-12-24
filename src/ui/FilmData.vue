<script setup lang="ts">
import { computed, shallowRef, watch } from "vue";
import { loadFilm } from "../engine/load";
import type { FilmData } from "../engine/types";
import { filmCharts } from "../film-charts";
import { settings } from "../store";
import CurveChart from "./CurveChart.vue";

const film = shallowRef<FilmData>();
const failed = shallowRef(false);

async function load(id: string): Promise<void> {
  failed.value = false;
  // The curves of another film must not stay under the new name while this one is loading.
  film.value = undefined;

  try {
    const data = await loadFilm(id);

    if (settings.value.film === id) {
      film.value = data;
    }
  } catch {
    if (settings.value.film === id) {
      failed.value = true;
    }
  }
}

watch(() => settings.value.film, load, { immediate: true });

const charts = computed(() => (film.value ? filmCharts(film.value, settings.value) : []));
</script>

<template>
  <div v-if="failed" class="failed" role="alert">
    <p>The film data could not be loaded. Check your connection.</p>
    <button type="button" class="button" @click="load(settings.film)">Load film data</button>
  </div>
  <div v-else-if="film" class="charts">
    <CurveChart v-for="chart in charts" :key="chart.title" v-bind="chart" />
  </div>
</template>

<style scoped>
.failed {
  display: grid;
  gap: var(--space-3);
  justify-items: start;
}

.charts {
  display: grid;
  gap: var(--space-5);
}
</style>
