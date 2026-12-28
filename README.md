# Film Lab

Turns phone photos into film photos, in the browser. It simulates what film does with light, using the
numbers that the film makers publish. No photo ever leaves the device.

**Try it: [filmlab.risanb.com](https://filmlab.risanb.com)**

- 64 films: colour negative (Portra 400, Gold 200, Ektar 100, CineStill 800T), slide (Velvia 50, Provia 100F,
  Kodachrome 64), infrared (Aerochrome), instant (Instax Mini), black and white (Tri-X 400, HP5 Plus) and cinema
  (Vision3 500T)
- The looks of three digital cameras: ARRI Alexa for cinema, Hasselblad X2D II, and nine looks of the Fujifilm X-T4
- Saves the colours of a look as a `.cube` file (LUT) for DaVinci Resolve and other video programs
- Negatives scanned by a photo lab, or printed on one of 9 papers
- Opens JPEG, HEIC, WebP, PNG, AVIF and RAW (DNG, Apple ProRAW, CR3, NEF, ARW, RAF and more)
- See your photo on up to four films at once, large and next to each other, and zoom into the same detail on all of them
- Compare with the original by slider, side by side, or by holding a button; edit and save many photos at once, or copy the look of
  one photo to others
- Tone curves, a colour mixer with a picker, colour grading, clarity, vignette and a histogram
- Light leaks, dust and scratches, as from an old camera
- Crop, straighten, turn and mirror, for each photo
- Keeps your photos and edits in the browser, so a reload loses nothing, until you remove them
- Simple sliders, a darkroom with every step of the process, and presets that can be shared as files or as a link
- Works without internet after the first visit, and can be installed as an app
- Takes photos from the share menu of Android, once it is installed
- Adds a border like that of a photo print, a Polaroid or an Instax, and a date, as old cameras and labs did
- Saves JPEG (keeps date and camera, and the GPS location only if you want), PNG and 16-bit TIFF

## Run it

```sh
npm install
npm run dev        # development server
npm test           # unit tests, also compares colours with spektrafilm
npm run test:e2e   # browser tests; needs `npx playwright install chromium` once, and after an update of Playwright
npm run test:e2e:safari    # the same in WebKit, the engine of Safari; needs `npx playwright install --with-deps webkit`
npm run test:e2e:firefox   # the same in Firefox, on Linux; needs `npx playwright install --with-deps firefox` and `xauth`
```

GitHub runs all tests for every pull request, in `.github/workflows/tests.yml`. It stores no caches and no artifacts.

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
the page shows that link. The build also writes `licenses.txt` with the licences of all parts.

## Visits

[PagePatrol](https://github.com/risan/pagepatrol), the site owner's own analytics at `patrol.risanb.com`, counts the
visits of `filmlab.risanb.com` without cookies. It gets the page address, the page before it, campaign tags such as
`utm_source`, the time on the page, how far they scrolled, and clicks on links to other sites. It also counts when
somebody adds photos, saves photos, or shares a look. It never gets a photo, its name or its settings. A copy of the site
on another address sends nothing. `src/visits.ts` starts it, `public/visits.js` on the film pages, and
`public/missing.js` on the 404 page.

## Error reports

Errors on `filmlab.risanb.com` go to [PagePatrol](https://github.com/risan/pagepatrol), the site owner's own error tracker at
`patrol.risanb.com`. A copy of the site on another address sends nothing. `src/errors.ts` starts it.

Only a build in Workers Builds sends reports, because only that one has a release. After `npm run deploy` from a computer,
the live site sends none until the next build there.

A report holds the error and its stack, the page address without the part after `?` or `#`, the browser, the screen and
window size, whether that page had the same error before, and up to 15 recent steps: pages opened, the kind of control
clicked, failed requests, and that something was printed as an error or warning. Everything that the code prints with
`console.error` or `console.warn` is reported.

A report never holds a photo. Quoted text, links, email addresses and numbers are removed from messages, because they can
hold the name of a file or typed text. A name without quotes is not recognised, so do not put one into an error message.

The build makes source maps, so that a report shows the original file and line. A build of `main` in Workers Builds
uploads them with the build secret `OOOPS_UPLOAD_TOKEN`, which only production builds may have. Every build then deletes
the maps from `dist/`.

Do not edit `src/vendor/ooops`: a test compares it with its `manifest.json`. It is the error client of Ooops!, which PagePatrol
continues, with the address of PagePatrol in `upload-maps.mjs`.

## Use the engine in another app

`packages/engine` turns the engine into a package for npm, without the interface. Its
[README](packages/engine/README.md) shows how to use it. `npm run build:engine` builds it, and
`npm publish ./packages/engine` publishes it. A test packs it, installs it in an empty project and compares the picture
with the one of the site.

## Design

`src/ui/style.css` is the design system: every space, text style and colour of the interface, for light and dark
screens. `tests/unit/design.test.ts` checks that components use nothing else and that all text can be read. The icons,
the logo and the badges of film makers and apps are drawn for Film Lab and live in `src/ui/kit/`.

It is plain CSS without Tailwind, because each component already keeps its own few styles next to its markup. There is
no Astro either: the app is one page, and `index.html` holds the text that search engines need.

## What is kept in the browser

- `localStorage` holds the look that all photos share, presets, favourites and the state of the window (`src/store.ts`).
- IndexedDB holds the photos, their own looks and their crops (`src/kept-photos.ts`). Only the
  tab that was opened last keeps them, and an older tab says so. The steps for undo are not kept. Private windows of
  Safari cannot store photos, and the app says so.
- A photo that ended the page, for example because it is too large for the phone, is not opened again by itself
  (`src/opening.ts`).

## Without internet

A service worker, `public/sw.js`, stores what the app needs. The first visit stores what it takes to open, and every film
that somebody looks at. The second visit, or the installed app, stores the rest: about 6 MB, unless the browser is set to
save data. `build/offline.ts` writes the names of all files into the page, so the worker is the same for every version.
With internet, the page always comes from the server, so a new version is there at once.

## Photos from other apps

`share_target` in `public/manifest.webmanifest` puts the installed app into the share menu of Android. Safari does not
support this. The phone sends the photos to `/share-photos`, where the service worker answers, stores them, and opens the
app. `src/shared-photos.ts` takes them out again. This only stays on the phone while the worker is there. If the browser
lost it but still has the app, the photos go to the server, which refuses them with status 405 and stores nothing.

## A page about each film

`build/film-pages.ts` writes plain HTML pages without JavaScript from `src/film-pages`: `/films/` with all films, and one
page per film with pictures, facts and its curves. It also writes the sitemap. The pictures are in `public/pictures`. Make
them again when the engine or the film data changes: `node tools/film-pictures.mjs`.

## How it works

`src/engine/film-model.ts` holds the whole model for single colours. A worker bakes it into small tables, and the
shaders in `src/engine/gl/` apply them to every pixel.

1. **Photo to light.** Phone photos have a contrast curve. It is undone, so the film receives the light of the scene.
   RAW files already hold that light.
2. **Exposure.** The spectral sensitivity of the film decides how much each of its three layers receives.
3. **Spread and halation.** Light scatters in the film and bounces off its back. Both happen before development. On
   CineStill, clipped light in a dark place counts as a lamp, which is far brighter than the phone could record.
4. **Development.** Characteristic curves turn exposure into dye density. Dye couplers let layers hold back each other.
5. **Grain.** Random density with the granularity of each film, measured in micrometres, so it fits every image size.
   Fine grain is shared by the three layers, and only coarse blotches have a colour, as in real scans.
6. **Scan or print.** A lab scanner reads the negative with narrow red, green and blue light. Or the negative is printed
   on simulated photo paper with enlarger filters. Slides and instant prints are viewed directly.

The ARRI Alexa has no film in it. Its light goes through ARRI's own wide gamut, Log C curve, tone curve and colour matrix,
in the order that ARRI describes, and there is no grain or halation. The Hasselblad X2D II takes the same steps, with a curve and
matrices that are fitted to measured colours (`tools/fit_hasselblad.py`). The Fujifilm X-T4 has a measured table for each look in
place of a curve and matrices (`src/engine/camera-table.ts`).

The `.cube` file is made by the same shaders (`src/io/lut.ts`). It holds 33 x 33 x 33 colours, for normal video in Rec. 709 or
sRGB, not for log. A colour table cannot hold what depends on neighbouring pixels: grain, halation, softness, clarity,
vignette, light leaks and dust.

Steps 2 to 4 and the print follow [spektrafilm](https://github.com/andreavolpato/spektrafilm) by Andrea Volpato. The
tests compare both: colours differ by 0.3 of 255 on average.

### What is measured and what is estimated

| Part                                                | Source                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Curves, sensitivity and dyes                        | Published data sheets, processed by spektrafilm, Negs and Fotufilm                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Velvia 50, T-MAX 400, Fomapan, Delta 100, XP2 Super | Read from the graphs in the makers' data sheets (`tools/digitize_*.py`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Lab scan                                            | Fitted to [scans of a colour chart](https://discuss.pixls.us/t/spectral-film-simulations-from-scratch/48209/898) on Portra 400, made on a Noritsu at three exposures; average error 4 ΔE once the lab's brightness and colour balance of each scan are matched                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Couplers                                            | Never published, so they are fitted to colours that were measured on real film. Colour negatives: 60 % of spektrafilm's values, which is closest for Portra 400. X-TRA 400 on paper then differs by 7 ΔE in a* and b* from what Fujifilm measured on Super 400, the film before it ([No. 44](https://www.fujifilm.com/jp/ja/about/rd/report/044), figure 6). Fujifilm slides: fitted to Fujifilm's measurements of a colour chart ([No. 49](https://www.fujifilm.com/jp/ja/about/rd/report/049), figure 2) on Velvia 100, Velvia 100F, Provia 100F and Astia 100F; average error 6 ΔE in a* and b*. The paper does not name its chart; its six colours fit the ColorChecker. Reds of Provia 100F stay about 13 % too weak, weaker than those of Astia. Velvia 50 is a little stronger than Provia, as in scans of the same scene. Provia 400X is an estimate, 4 ΔE from a target that is derived from two figures: the same chart on Provia 400F ([No. 46](https://www.fujifilm.com/jp/ja/about/rd/report/046), figure 16), moved by how 400X differs from the older films ([No. 52](https://www.fujifilm.com/jp/ja/about/rd/report/052), figure 3). Sensia 100 was never measured and is an estimate too. It borrows one set for the four films of No. 49, which also comes closer to that target than spektrafilm's values (6 instead of 11 ΔE). Slides by Kodak and Agfa keep spektrafilm's values, which are estimates |
| CineStill 800T                                      | No data is published. Kodak Vision3 500T without its backing layer and with more contrast; the size and strength of the glow are matched to scans of street lamps                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Grain                                               | RMS granularity or Print Grain Index from the data sheets; for Portra 400NC, 400VC, Lomography 100, Phoenix 200, CineStill 400D, Eterna, Delta 100 and XP2 Super an estimate. Its strength in a scan is measured on Portra 400                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Fomapan and XP2 Super sensitivity                   | The graph in the data sheet has no scale, so its height is an estimate                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Aerochrome                                          | A phone photo holds no infrared light. Plants are found by their colour (2g - r - b) and get up to 8 times the red light as infrared; an estimate. Kodak describes what the other two layers see                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Instax Mini                                         | Curves, sensitivity and dyes are read from Fujifilm's data sheet AF3-076E (`tools/digitize_instax.py`). Of its sharpness the sheet only gives 12 lines per millimetre; the blur is that of the other films, made wide enough to leave a tenth of the contrast there, which is an estimate. Its dye graph includes the gray of the paper; 0.13 is taken off, so that each dye keeps the 0.04 that the dyes of Fujifilm's photo paper have at their lowest. No colours were ever measured on it, so their strength is not checked. No couplers, no grain and no halation, because nothing is published. Of the border only the total is published, 24 mm for top and bottom; the split of 7 and 17 mm is an estimate                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ARRI Alexa                                          | Formulas and matrices from ARRI's paper on [Log C](https://www.arri.com/resource/blob/31918/66f56e6abb6e5b6553929edf9aa7483e/2017-03-alexa-logc-curve-in-vfx-data.pdf), for EI 800. The tone curve is read from the graph in ARRI's paper [ALEXA Color Processing](https://www.samys.com/images/pdf/ALEXA-Color-Processing-White-Paper.pdf) (`tools/digitize_arri.py`). It is exposed about half a stop brighter, so that a gray card gets as bright as on the slides. The video signal is shown as it is on screens of computers, which read it as sRGB. ARRI's own colour files are not used                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Hasselblad X2D II                                   | Hasselblad publishes nothing about its colours. [Thomas Hammoudi](https://github.com/ThomasHMD/hncs-lightroom-profile) measured what its program Phocus makes of their own RAW photos (CC BY 4.0). The pictures that the camera itself saves are a little different. One curve and two matrices are fitted to 155 of these photos (`tools/fit_hasselblad.py`). On scenes that were left out of the fit, the typical difference from Phocus is 2.6 (median CIEDE2000; 90 % are below 5.1). Strong colours from blue-green to light blue are the least exact: typically 5 to 7, and one in ten light blues is off by more than 12. One in ten deep blues is off by about 10 or more. The strong blue-greens and light blues come from 3 or 4 scenes, pinks and magentas from 2. Photos from ISO 6400 up are left out. One camera and three lenses, with few photos in warm light. From 2.5 stops above gray there are few measurements, so the soft end of the curve is an estimate. A gray card gets as bright as on the slides                                                                                                                                                                                                                                                                                                                                                                                             |
| Fujifilm X-T4                                       | [JackalCOB](https://github.com/storytold/lightcraft/pull/2445) let the camera develop charts of 3906 known colours in its nine colour film simulations, and fitted a table to each result (MIT or Apache-2.0). JackalCOB reports a mean difference of 0.4 to 0.5 CIEDE2000 from the camera, on charts that were left out of the fit. Checked here for Provia, with three free RAW photos and the pictures that the camera made of them: about 1. The tables start from what the sensor saw; here they start from the colours of the photo, as if the sensor saw colours like the eye does, so the result is less exact. The app works with a grid of 33 steps per colour, which adds a little for the strongest colours. Black and white looks, grain and the other settings of the camera are not included. On a chart, Provia, Velvia, Astia and Classic Chrome of the X100T, of the generation of the X-T1, [measured by darktable](https://www.darktable.org/2016/05/colour-manipulation-with-the-colour-checker-lut-module/), differ from these by 1.5 to 1.9 (median)                                                                                                                                                                                                                                                                                                                                                |
| Undoing the phone's contrast                        | A typical camera curve; the real one differs per phone and photo                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |

### Film data

`public/stocks/` is generated. To rebuild it, install the `experimental` branch of spektrafilm (commit 28bf883), get a
copy of [Negs](https://github.com/noahhaasis/negs) (commit 2e24950), and run the scripts in `tools/`:

```sh
python tools/make_profiles.py
python tools/fit_hasselblad.py <measurements> tools/data/hasselblad_x2d.json
python tools/export_web_data.py <negs>/data
python tools/export_web_data.py <negs>/data --reference   # reference colours for the tests
python tools/make_fixtures.py                             # test photos
```

## Licences

- Code: GPL-3.0-or-later. It is derived from spektrafilm (GPL-3.0).
- Film data in `public/stocks/`, `src/engine/data/` and `tools/data/`: CC BY-SA 4.0, except where `public/film-data-license.txt`
  names another licence, such as MIT for the Fujifilm X-T4. That file also says who made which film.
- Libraries keep their own licences. `licenses/` holds those of the code inside the WebAssembly files.
- Sample photos in `public/samples/`: CC0, from Wikimedia Commons (`Another look at Darwin While Driving into Town.jpg`,
  `Séjour à Singapour, Wikimania 2023. 20.jpg`, `Flower Mix.jpg`), made smaller.

Film names are trademarks of their owners. This project is not connected to any film maker, to ARRI or to Hasselblad.
The looks of the X-T4 are not made or endorsed by Fujifilm.
