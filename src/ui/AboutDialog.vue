<script setup lang="ts">
import { useTemplateRef } from "vue";

const dialog = useTemplateRef<HTMLDialogElement>("dialog");
const sourceUrl = import.meta.env.VITE_SOURCE_URL as string | undefined;

defineExpose({ open: () => dialog.value!.showModal() });
</script>

<template>
  <dialog ref="dialog" aria-labelledby="about-title">
    <h2 id="about-title">About Film Lab</h2>
    <p>
      Film Lab does not use filters or preset colour tables. It calculates what film does with
      light: how each layer reacts to colour, how the dyes form, and how a lab scans the negative or
      prints it on paper. The numbers come from the data sheets that the film makers publish.
    </p>
    <h3>Your photos stay with you</h3>
    <p>Everything runs in your browser. No photo is ever uploaded, and there is no tracking.</p>
    <h3>How exact is it?</h3>
    <p>
      Most films follow published data. The colours of the lab scan and the strength of the grain
      were compared with real scans of Portra 400. Phones already edit their pictures, so the result
      is close, not identical, to a real roll. RAW photos give the best match. No data is published
      for CineStill: 800T is built from Kodak Vision3 500T, the film it is made from. CineStill
      400D, Lomography 100, Superia 200 and Phoenix 200 are less exact than the others.
    </p>
    <h3>Credits and licences</h3>
    <p>
      The model and much of the film data come from
      <a
        href="https://github.com/andreavolpato/spektrafilm"
        target="_blank"
        rel="noopener noreferrer"
        >spektrafilm by Andrea Volpato</a
      >
      (code GPL-3.0, data CC BY-SA 4.0). More films come from
      <a href="https://github.com/noahhaasis/negs" target="_blank" rel="noopener noreferrer"
        >Negs by Noah Haasis</a
      >
      and
      <a href="https://fotufilm.com" target="_blank" rel="noopener noreferrer"
        >Fotufilm by MUAStudio Inc.</a
      >
      (data CC BY-SA 4.0). Changes: rewritten for the browser, a lab scan, five more films, new
      grain and dye coupler values.
      <a href="/film-data-license.txt" target="_blank">Who made which film</a>. Film Lab is free
      software under GPL-3.0, and its film data is CC BY-SA 4.0. RAW decoding by LibRaw, HEIC
      decoding by libheif. The sample photos are in the public domain (CC0).
      <a href="/licenses.txt" target="_blank">All licences</a
      ><template v-if="sourceUrl"
        >, <a :href="sourceUrl" target="_blank" rel="noopener noreferrer">source code</a></template
      >.
    </p>
    <p class="small">
      Film names are trademarks of their owners and only say which film is simulated. Film Lab is
      not connected to any film maker.
    </p>
    <form method="dialog"><button class="button">Close</button></form>
  </dialog>
</template>

<style scoped>
dialog {
  width: min(560px, calc(100vw - 32px));
}

h2 {
  margin-bottom: 12px;
  font-size: 20px;
}

h3 {
  margin: 18px 0 4px;
  font-size: 15px;
}

.small {
  margin: 18px 0;
  color: var(--muted);
  font-size: 13px;
}

form {
  display: flex;
  justify-content: flex-end;
}
</style>
