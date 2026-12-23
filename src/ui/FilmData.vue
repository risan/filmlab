<script setup lang="ts">
import { computed, shallowRef, watch } from "vue";
import {
  couplerMatrix,
  CURVE_SIZE,
  filmCurves,
  filmGamma,
  LOG_EXPOSURE_MAX,
  LOG_EXPOSURE_MIN,
} from "../engine/film-model";
import { loadFilm } from "../engine/load";
import { WAVELENGTHS } from "../engine/stocks";
import type { FilmData } from "../engine/types";
import { filmCard } from "../films";
import { settings } from "../store";
import CurveChart, { type Series } from "./CurveChart.vue";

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

const LAYERS = [
  { name: "Red", color: "var(--layer-red)" },
  { name: "Green", color: "var(--layer-green)" },
  { name: "Blue", color: "var(--layer-blue)" },
];
const DYES = ["Cyan dye", "Magenta dye", "Yellow dye"];
/** Data sheets stop here too: such a layer sees less than a thousandth of the light. */
const NOT_SENSITIVE = -3.5;
const CURVE_STEP = 8;
const wavelengths = Array.from({ length: WAVELENGTHS }, (_, i) => 380 + i * 5);
const curveSamples = Array.from(
  { length: Math.floor((CURVE_SIZE - 1) / CURVE_STEP) + 1 },
  (_, i) => i * CURVE_STEP,
);
const exposures = curveSamples.map(
  (i) => LOG_EXPOSURE_MIN + ((LOG_EXPOSURE_MAX - LOG_EXPOSURE_MIN) * i) / (CURVE_SIZE - 1),
);

/** Black and white film has one layer. The engine holds it as three equal ones. */
const layers = (
  values: (layer: number) => (number | null)[],
  names = LAYERS.map((layer) => layer.name),
): Series[] =>
  film.value?.info.mono
    ? [{ name: "Film", color: "var(--ink)", values: values(0) }]
    : LAYERS.map((layer, k) => ({ ...layer, name: names[k]!, values: values(k) }));

const response = computed(() => {
  if (!film.value) {
    return [];
  }

  const { info } = film.value;
  const { final } = filmCurves(
    film.value,
    couplerMatrix(film.value, settings.value),
    filmGamma(info, settings.value),
  );

  return layers((k) => curveSamples.map((i) => final[i * 3 + k]!));
});
const spectral = (data: Float32Array, k: number, missing = -Infinity) =>
  wavelengths.map((_, i) => (data[i * 3 + k]! > missing ? data[i * 3 + k]! : null));
const sensitivity = computed(() => {
  const data = film.value;

  return data ? layers((k) => spectral(data.sensitivity, k, NOT_SENSITIVE)) : [];
});
const dyes = computed(() => {
  const data = film.value;

  return data ? layers((k) => spectral(data.dyes, k), DYES) : [];
});
</script>

<template>
  <div v-if="failed" class="failed" role="alert">
    <p>The film data could not be loaded. Check your connection.</p>
    <button type="button" class="button" @click="load(settings.film)">Load film data</button>
  </div>
  <div v-else-if="film" class="charts">
    <CurveChart
      title="Characteristic curves"
      :about="`How dark ${film.info.mono ? '' : 'each layer of '}${filmCard(film.info.id).name} gets with more light. Zero is middle gray.`"
      :x="exposures"
      :series="response"
      x-label="Log exposure"
      y-label="Density"
      :x-ticks="[-4, -2, 0, 2, 4]"
    />
    <CurveChart
      title="Spectral sensitivity"
      :about="`Which colours of light ${film.info.mono ? 'the film' : 'each layer'} reacts to, on a log scale. Zero is the strongest reaction.`"
      :x="wavelengths"
      :series="sensitivity"
      x-label="Wavelength (nm)"
      y-label="Log sensitivity"
      :x-ticks="[400, 500, 600, 700]"
    />
    <CurveChart
      v-if="!film.info.mono"
      title="Dyes"
      about="Which light each dye in the developed film absorbs."
      :x="wavelengths"
      :series="dyes"
      x-label="Wavelength (nm)"
      y-label="Density"
      :x-ticks="[400, 500, 600, 700]"
    />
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
