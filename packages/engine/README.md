# Film Lab engine

Gives photos the look of 53 real films, in the browser. This is the engine of
[Film Lab](https://filmlab.risanb.com). It simulates how film reacts to light, from the data that the film makers
publish. Photos are never sent anywhere.

```sh
npm install @risan/filmlab
```

```js
import { develop, FILMS } from "@risan/filmlab";

const picture = await develop(file, { film: "kodak_portra_400", grain: 80 }, { longSide: 2048 });
image.src = URL.createObjectURL(picture);
```

- `file` is a `File` or `Blob`: JPEG, HEIC, WebP, PNG, AVIF or RAW. RAW files need their name, so pass a `File`.
- The second value is the look. `FILMS` lists the films, `DEFAULTS` holds all settings and `RANGES` their limits.
- The third value is how to save it, all optional: `format` (`"jpeg"`, `"png"` or `"tiff"`), `quality` (1 to 100),
  `longSide` in pixels, `removePlace` (`false` keeps the GPS location of a JPEG), `crop` and `seed` for the grain.

For a live preview on a canvas, use the `Engine` class. The
[viewer of Film Lab](https://github.com/risan/filmlab/blob/main/src/ui/PhotoViewer.vue) shows how. That part can still
change between versions.

## What it needs

- A browser with WebGL2 and module workers. It does not run in Node.js.
- A bundler that understands `new URL("file", import.meta.url)`. It is tested with Vite 8, which needs this setting:

  ```js
  export default { worker: { format: "es" } };
  ```

  If the development server of an older Vite does not find a file, also add
  `optimizeDeps: { exclude: ["@risan/filmlab"] }`.

The film data and the decoders for RAW and HEIC are only downloaded when a photo needs them.

## Licence

The code is GPL-3.0-or-later: **a program that you give to others with this package inside must be free software under
the GPL as well.** The film data is CC BY-SA 4.0. `dist/licenses.txt` holds all licences and credits. Film names are
trademarks of their owners, and this project is not connected to any film maker.
