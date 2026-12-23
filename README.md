# Film Lab

Turns phone photos into film photos, in the browser. It simulates what film does with light, using the
numbers that Kodak and Fujifilm publish. No photo ever leaves the device.

**Try it: [filmlab.risanb.com](https://filmlab.risanb.com)**

- 22 films, including Portra 400, Gold 200, C200, Velvia 50, Provia 100F, Ektar 100 and CineStill 800T
- Opens JPEG, HEIC, WebP, PNG, AVIF and RAW (DNG, Apple ProRAW, CR3, NEF, ARW, RAF and more)
- Compare by slider, side by side, or by holding a button; edit and save many photos at once
- Simple sliders, a pro panel with every step of the process, and presets that can be shared as files
- Saves JPEG (keeps date and camera, and the GPS location only if you want), PNG and 16-bit TIFF

## Run it

```sh
npm install
npm run dev        # development server
npm test           # unit tests, also compares colours with spektrafilm
npm run test:e2e   # browser tests; needs `npm run build` first and `npx playwright install chromium` once
```

## Publish it

```sh
export VITE_SOURCE_URL=https://github.com/risan/filmlab
npm run deploy -- --profile <your cf profile>
```

This uploads static files to Cloudflare Workers, which is free. The address is in `cloudflare.config.ts`. When the
profile can use more than one account, also set `CLOUDFLARE_ACCOUNT_ID`.

To publish every push to `main` automatically, connect the repository in the Cloudflare dashboard, under Settings >
Build of the Worker:

- Build command: `VITE_SOURCE_URL=https://github.com/risan/filmlab npm run build:publish`
- Deploy command: `npx cf deploy ./dist`

`npm run deploy` stops when `VITE_SOURCE_URL` is not set. The GPL requires a public link to the source code, and
the About window shows that link. The build also writes `licenses.txt` with the licences of all parts.

## How it works

`src/engine/film-model.ts` holds the whole model for single colours. A worker bakes it into small tables, and the
shaders in `src/engine/gl/` apply them to every pixel.

1. **Photo to light.** Phone photos have a contrast curve. It is undone, so the film receives the light of the scene.
   RAW files already hold that light.
2. **Exposure.** The spectral sensitivity of the film decides how much each of its three layers receives.
3. **Spread and halation.** Light scatters in the film and bounces off its back. Both happen before development.
4. **Development.** Characteristic curves turn exposure into dye density. Dye couplers let layers hold back each other.
5. **Grain.** Random density with the granularity of each film, measured in micrometres, so it fits every image size.
6. **Print and scan.** Negatives are printed on simulated photo paper with enlarger filters. Slides are viewed directly.

Steps 2 to 4 and 6 follow [spektrafilm](https://github.com/andreavolpato/spektrafilm) by Andrea Volpato. The tests
compare both: colours differ by less than 0.4 of 255 on average.

### What is measured and what is estimated

| Part                         | Source                                                                                                                       |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Curves, sensitivity and dyes | Published data sheets, processed by spektrafilm                                                                              |
| Velvia 50                    | Curves, sensitivity and dyes read from the graphs in Fujifilm's data sheet (`tools/digitize_velvia50.py`)                    |
| Couplers                     | Never published. spektrafilm's author set them by eye; for Velvia 50 they are raised until skies and leaves match Velvia 100 |
| CineStill 800T               | No data is published. Kodak Vision3 500T without its backing layer; glow and development by eye                              |
| Grain                        | RMS granularity (Fujifilm, slides) or Print Grain Index (Kodak); cinema films are estimates                                  |
| Undoing the phone's contrast | A typical camera curve; the real one differs per phone and photo                                                             |

### Film data

`public/stocks/` is generated. To rebuild it, install spektrafilm and run the scripts in `tools/`:

```sh
python tools/make_profiles.py
python tools/export_web_data.py
python tools/export_web_data.py --reference   # reference colours for the tests
python tools/make_fixtures.py                 # test photos
```

## Licences

- Code: GPL-3.0-or-later. It is derived from spektrafilm (GPL-3.0).
- Film data in `public/stocks/`, `src/engine/data/` and `tools/data/`: CC BY-SA 4.0, see `public/stocks/LICENSE.txt`.
- Libraries keep their own licences. `licenses/` holds those of the code inside the WebAssembly files.
- Sample photos in `public/samples/`: CC0, from Wikimedia Commons (`Another look at Darwin While Driving into Town.jpg`,
  `Séjour à Singapour, Wikimania 2023. 20.jpg`, `Flower Mix.jpg`), made smaller.

Film names are trademarks of their owners. This project is not connected to Kodak, Fujifilm or CineStill.
