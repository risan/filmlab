<script setup lang="ts">
import { useTemplateRef } from "vue";

const dialog = useTemplateRef<HTMLDialogElement>("dialog");
const KEYS: [keys: string, does: string][] = [
  ["Ctrl Z", "Undo"],
  ["Ctrl Shift Z", "Redo"],
  ["Ctrl S", "Save"],
  ["O", "Hold to see the original"],
  ["Z", "Zoom to full size and back"],
  ["← →", "Photo before or after"],
  ["C", "Crop"],
  ["H", "Hide or show the controls"],
  ["?", "This help"],
];
const sourceUrl = import.meta.env.VITE_SOURCE_URL as string | undefined;

defineExpose({ open: () => dialog.value!.showModal() });
</script>

<template>
  <dialog ref="dialog" aria-labelledby="help-title">
    <h2 id="help-title">Help</h2>
    <ol>
      <li>Add your photos. You can also drop them anywhere, or paste them.</li>
      <li>Choose a film. Every photo gets the same look, unless you choose “This photo only”.</li>
      <li>Change what you like under Edit, then save. The original file stays as it is.</li>
    </ol>
    <p>
      Double-click a slider to bring it back to the start. To change one colour, open “Colour mixer”
      under Edit and pick it from the photo.
    </p>
    <section class="keys">
      <h3>Keys</h3>
      <dl>
        <div v-for="[keys, does] in KEYS" :key="keys">
          <dt>
            <kbd v-for="key in keys.split(' ')" :key="key">{{ key }}</kbd>
          </dt>
          <dd>{{ does }}</dd>
        </div>
      </dl>
    </section>
    <h3>What Film Lab does</h3>
    <p>
      Film Lab does not use filters or preset colour tables. It calculates what film does with
      light: how each layer reacts to colour, how the dyes form, and how a lab scans the negative or
      prints it on paper. The numbers come from the data sheets that the film makers publish.
    </p>
    <h3>Your photos stay with you</h3>
    <p>Everything runs in your browser. No photo is ever uploaded.</p>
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
  width: min(560px, calc(100vw - 2 * var(--space-4)));
}

ol {
  display: grid;
  gap: var(--space-1);
  margin: var(--space-3) 0;
  padding-left: var(--space-5);
}

h3 {
  margin: var(--space-5) 0 var(--space-1);
}

dl {
  display: grid;
  gap: var(--space-2) var(--space-6);
  margin: var(--space-2) 0 0;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
}

dl div {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
}

dt {
  display: flex;
  order: 1;
  gap: var(--space-half);
}

dd {
  margin: 0;
}

kbd {
  min-width: var(--space-6);
  padding: var(--space-half) var(--space-1);
  border-radius: var(--radius-small);
  background: var(--raised);
  box-shadow: inset 0 0 0 1px var(--line);
  font: var(--type-caption);
  text-align: center;
}

.small {
  margin: var(--space-5) 0;
  color: var(--muted);
  font: var(--type-caption);
}

form {
  display: flex;
  justify-content: flex-end;
}

/* Keys are for people with a keyboard. */
@media (pointer: coarse) {
  .keys {
    display: none;
  }
}
</style>
