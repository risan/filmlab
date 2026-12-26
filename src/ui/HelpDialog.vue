<script setup lang="ts">
import { useTemplateRef } from "vue";
import { photos, removeAllPhotos } from "../store";
import AppIcon from "./kit/AppIcon.vue";
import { AUTHOR_URL, isOnGitHub, SOURCE_URL } from "./links";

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
  ["P", "Hide or show the film roll"],
  ["?", "This help"],
];

/** The message about it, with the way back, would be behind this window. */
function removeAll(): void {
  dialog.value!.close();
  removeAllPhotos();
}

defineExpose({ open: () => dialog.value!.showModal() });
</script>

<template>
  <dialog ref="dialog" aria-labelledby="help-title">
    <h2 id="help-title">Help</h2>
    <ol>
      <li>Add your photos. You can also drop them anywhere, or paste them.</li>
      <li>
        Choose a film. Every photo gets the same look, unless you choose “This photo only”. You can
        compare films on a large picture, zoom in there to see their grain, and copy the look of one
        photo to others.
      </li>
      <li>
        Change what you like under Edit, where you can also add a border or a date. Then save. The
        original file stays as it is.
      </li>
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
      For film, Film Lab does not use filters or preset colour tables. It calculates what film does
      with light: how each layer reacts to colour, how the dyes form, and how a lab scans the
      negative or prints it on paper. The numbers come from the data sheets that the film makers
      publish. The looks of digital cameras come from published formulas or from measurements. For
      the Fujifilm X-T4, these are measured colour tables.
    </p>
    <h3>Your photos stay with you</h3>
    <p>
      Everything runs in your browser, also without internet once you have been here before. No
      photo is ever uploaded. Your photos and edits are kept in this browser, so they are still here
      after a reload, until you remove them. Your browser can also delete them when space gets low,
      so save the pictures that matter.
    </p>
    <p>
      On an Android phone, install Film Lab from the menu of Chrome. Then you can share photos from
      your gallery straight to Film Lab.
    </p>
    <button
      type="button"
      class="button remove"
      :disabled="!photos.some((photo) => !photo.sample)"
      @click="removeAll"
    >
      <AppIcon name="trash" />Remove all photos
    </button>
    <h3>How exact is it?</h3>
    <p>
      Most films follow published data. The colours of the lab scan and the strength of the grain
      were compared with real scans of Portra 400. Phones already edit their pictures, so the result
      is close, not identical, to a real roll. RAW photos give the best match. No data is published
      for CineStill: 800T is built from Kodak Vision3 500T, the film it is made from. CineStill
      400D, Lomography 100, both LomoChrome films, Superia 200 and Phoenix 200 are less exact than
      the others. For Instax Mini, the strength of the colours is an estimate. The Hasselblad look
      is fitted to colours that a photographer measured, and the Fujifilm X-T4 looks are measured on
      that camera. They expect what its sensor saw, so with a phone photo they are close, not
      identical. Aerochrome is a guess: it saw infrared light, which phones do not record, so here
      everything green turns red.{{ " " }}
      <a href="/films/" target="_blank" rel="noopener">See all films with pictures and data</a>.
    </p>
    <h3>Who made it</h3>
    <p>
      Film Lab is made by <a :href="AUTHOR_URL" target="_blank" rel="noopener">Risan</a>. It is free
      software, and everybody can read and improve it.
    </p>
    <a class="button source" :href="SOURCE_URL" target="_blank" rel="noopener">
      <AppIcon v-if="isOnGitHub" name="github" />Source code
    </a>
    <h3>Credits and licences</h3>
    <ul>
      <li>
        <b>Film model and much of the film data:</b>{{ " " }}
        <a
          href="https://github.com/andreavolpato/spektrafilm"
          target="_blank"
          rel="noopener noreferrer"
          >spektrafilm by Andrea Volpato</a
        >
        (code GPL-3.0, data CC BY-SA 4.0)
      </li>
      <li>
        <b>More films:</b>{{ " " }}
        <a href="https://github.com/noahhaasis/negs" target="_blank" rel="noopener noreferrer"
          >Negs by Noah Haasis</a
        >
        and
        <a href="https://fotufilm.com" target="_blank" rel="noopener noreferrer"
          >Fotufilm by MUAStudio Inc.</a
        >
        (data CC BY-SA 4.0).
        <a href="/film-data-license.txt" target="_blank">Who made which film</a>
      </li>
      <li>
        <b>Hasselblad colours:</b>{{ " " }}
        <a
          href="https://github.com/ThomasHMD/hncs-lightroom-profile"
          target="_blank"
          rel="noopener noreferrer"
          >measured by Thomas Hammoudi</a
        >
        (data CC BY 4.0)
      </li>
      <li>
        <b>Fujifilm X-T4 colours:</b>{{ " " }}
        <a
          href="https://github.com/storytold/lightcraft/pull/2445"
          target="_blank"
          rel="noopener noreferrer"
          >measured by JackalCOB for LightCraft</a
        >
        (data MIT)
      </li>
      <li>
        <b>Changed here:</b> rewritten for the browser, a lab scan, more films, new grain and dye
        coupler values
      </li>
      <li><b>Film Lab itself:</b> code GPL-3.0, film data CC BY-SA 4.0 where no other is named</li>
      <li><b>File formats:</b> RAW by LibRaw, HEIC by libheif</li>
      <li><b>Sample photos:</b> public domain (CC0)</li>
      <li><a href="/licenses.txt" target="_blank">All licences</a></li>
    </ul>
    <p class="small">
      The names of films and apps are trademarks of their owners. They only say which film is
      simulated, and which app a shape is for. Film Lab is not connected to any of them.
    </p>
    <form method="dialog"><button class="button">Close</button></form>
  </dialog>
</template>

<style scoped>
dialog {
  width: min(560px, calc(100vw - 2 * var(--space-4)));
}

ol,
ul {
  display: grid;
  gap: var(--space-1);
  margin: var(--space-3) 0;
  padding-left: var(--space-5);
}

ul {
  margin: 0;
}

li::marker {
  color: var(--muted);
}

b {
  font: var(--type-label);
}

.remove,
.source {
  margin-top: var(--space-3);
  color: inherit;
  text-decoration: none;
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
