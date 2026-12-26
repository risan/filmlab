# Film Lab engine

Gives photos the look of 64 real films, in the browser. This is the engine of
[Film Lab](https://filmlab.risanb.com). It simulates how film reacts to light, from the data that the film makers
publish. It also has 11 looks of digital cameras: nine of the Fujifilm X-T4, and one each of ARRI and Hasselblad. They
come from published formulas or from measurements. Photos are never sent anywhere.

```sh
npm install @risan/filmlab
```

```js
import { develop, FILMS } from "@risan/filmlab";

const picture = await develop(file, { film: "kodak_portra_400", grain: 80 }, { longSide: 2048 });
image.src = URL.createObjectURL(picture);
```

- `file` is a `File` or `Blob`: JPEG, HEIC, WebP, PNG, AVIF or RAW. RAW files need their name, so pass a `File`.
- The second value is the look. `DEFAULTS` holds all settings and `RANGES` their limits.
- `FILMS` lists the films and the camera looks. Those of cameras have the `type` `"digital"`. Choose either with `film`.
  Settings that only make sense for film, such as grain, halation and dust, do nothing with a camera look.
- The third value is how to save it, all optional: `format` (`"jpeg"`, `"png"` or `"tiff"`), `quality` (1 to 100),
  `longSide` in pixels, `removePlace` (`false` keeps the GPS location of a JPEG), `crop` and `seed`.
- `seed` is a number that decides the pattern of the grain and the dust. It is 1 when left out, so the same call always gives the
  same picture. Film Lab itself gives every photo another seed.
- Wrong values reject the promise with a `RangeError`. Settings outside of their limits move to the nearest limit.

For a live preview on a canvas, use the `Engine` class. The
[viewer of Film Lab](https://github.com/risan/filmlab/blob/main/src/ui/PhotoViewer.vue) shows how. Call `destroy()`
when the canvas leaves the page. That part can still change between versions.

## What it needs

- A browser with WebGL2 that can draw into float textures (`EXT_color_buffer_float` or
  `EXT_color_buffer_half_float`), module workers and `OffscreenCanvas`. Current Chrome, Edge, Firefox and Safari have
  them. It is tested in Chromium, Firefox and WebKit, the engine of Safari. It does not run in Node.js.
- A bundler that follows `new Worker(new URL("file", import.meta.url))`, and also the files that such a worker loads
  itself. Only Vite 8 is tested. It needs this setting:

  ```js
  export default { worker: { format: "es" } };
  ```

  If the development server of an older Vite does not find a file, also add
  `optimizeDeps: { exclude: ["@risan/filmlab"] }`.

The film data and the decoders for RAW and HEIC are only downloaded when a photo needs them.

## Licence

The code is GPL-3.0-or-later: **a program that you give to others with this package inside must be free software under
the GPL as well.** The film data is CC BY-SA 4.0, except the tables of the Fujifilm X-T4, which are MIT. The decoders
for RAW and HEIC inside this package keep their own licences, such as the LGPL. `dist/licenses.txt` holds all licences
and credits. Film and camera names are trademarks of their owners, and this project is not connected to any maker of
films or cameras.
