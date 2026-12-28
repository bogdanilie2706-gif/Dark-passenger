<h1><img src="extension/icons/icon-full.svg" width="56" height="56" alt="" align="absmiddle"> Dark Passenger</h1>

A Firefox extension that gives light websites and PDFs a dark theme **learned from real, designer-made dark themes**, instead of inverting their colors.

| Light | Dark Passenger |
|---|---|
| ![Wikipedia, light](docs/img/wikipedia-light.png) | ![Wikipedia with Dark Passenger](docs/img/wikipedia-dark-passenger.png) |
| ![National Park Service, light](docs/img/nps-light.png) | ![National Park Service with Dark Passenger](docs/img/nps-dark-passenger.png) |
| ![NASA fact sheet (PDF), light](docs/img/pdf-light.png) | ![The same PDF in the dark viewer](docs/img/pdf-dark-passenger.png) |

**Install:** Firefox Add-ons link coming soon. Until then, [run it from source](#run-it-from-source).

## What it does

- Themes sites that have no dark theme and stays off where the site has its own.
- Keeps the hue of brand colors, leaves photos alone, makes dark logos and icons visible.
- Checks text against the background it is really shown on (WCAG contrast).
- Opens PDFs from the web in a dark viewer, with search, text selection and the original file on save and print.
- Per site: on/off and a darker or lighter background. Settings: force the theme on a site that has its own.

## How it works

```mermaid
flowchart LR
  A["170 sites with their<br>own dark theme"] -->|"render light and dark,<br>match elements"| B["99,877 color pairs"]
  B -->|train| C["Gradient-boosted<br>trees"]
  C -->|export to JSON| D["Extension"]
  E["Light page"] -->|"colors, roles, sizes"| D
  D --> F["One color map<br>per site, cached"]
```

1. **Collect.** Sites that ship a dark theme are rendered in both modes. Each element gives a pair: the light color with its context, and the dark color the designers chose.
2. **Learn.** A scikit-learn model predicts the dark color in OKLab from 36 features: the color, its role (background, text, link, border), the element, the background behind it, its size and the site's palette.
3. **Theme.** On the first visit the extension reads the page's colors and the model, running in the browser, makes one map for the whole site. Rules then fix contrast, keep brand hues, and handle logos, gradients and pictures.
4. **Remember.** The map is stored on the device, so later visits are themed while the page loads.

## Results

**Compared with real dark themes.** 26 sites that were kept out of training. ΔE (CIEDE2000) is the distance to the colors the site's own designers chose; lower is closer.

| | ΔE, average per site | ΔE, backgrounds by area | ΔE, text | Text that passes WCAG |
|---|---|---|---|---|
| Lightness inversion | 27.6 | 20.1 | 25.8 | 71.8% |
| Dark Reader (default settings) | 11.4 | 7.2 | 9.8 | 97.2% |
| **Dark Passenger** | **10.7** | **6.6** | **8.5** | **100%** |

Dark Reader is closer when every background counts the same, whatever its size (13.2 against 14.4). All numbers: [eval/RESULTS.md](eval/RESULTS.md).

**On sites without a dark theme**, the ones it is made for: 32 sites, second visit, first three screens. Every one of the 3,407 texts checked passes WCAG on the background painted behind it (on the untouched light pages: 91.6%). On average 0.1% of the first screen stays light, and no photo is inverted. 4 of the 32 were already dark and were left alone. Per site: [eval/RESULTS-light-only.md](eval/RESULTS-light-only.md).

## The hard parts

- **No white flash.** The theme has to be there before the first paint. On later visits the stored map is applied from `document_start`; on a first visit a dark cover hides the page until its colors are known.
- **Speed on heavy pages.** Shops and news sites have thousands of elements and keep adding more. The extension reads the site's style rules once to find which elements can have a color at all, and works in small slices so the page stays responsive.
- **Pictures with a meaning.** A dark logo has to turn light, a photo must not change, and a drawing made for white paper needs something in between. Small rules on the pixels decide, without a neural network.
- **PDFs.** A PDF page is just a picture on a canvas. A worker recolors its pixels, keeps photos and colored shapes, and uses the text layer so that a word keeps one color.

## Known limits

- PDFs opened from disk stay in Firefox's own viewer: extensions cannot see or read them. Password-protected PDFs go there too.
- Colors that a site draws on a canvas, and frames from other hosts with ads, may stay light.
- Firefox for desktop only (version 142 or newer).

## Privacy

Everything runs in the browser. No account, no analytics, nothing is sent anywhere. Details: [release/privacy.md](release/privacy.md).

## Run it from source

You need Node.js and Firefox 142 or newer. The PDF viewer uses Mozilla's PDF.js, which is not in this repository: [release/README.md](release/README.md#build-the-package) says how to add it.

```
cd extension
npm install
npm start
```

Or open `about:debugging` → *This Firefox* → *Load Temporary Add-on* and choose `extension/manifest.json`.

| Folder | What is in it |
|---|---|
| `extension/` | the add-on: plain JavaScript, no build step |
| `collector/` | site rendering, color pairs, screenshots, speed and regression checks ([all commands](collector/README.md#all-commands-of-the-project)) |
| `model/` | features, training, export (Python, scikit-learn) |
| `eval/` | metrics and results |

Tests: `npm test` in `extension/` and `collector/`, `pytest` in `model/`.

## License

[GNU GPL 3.0](LICENSE). The PDF viewer is Mozilla's PDF.js, under the Apache License 2.0.
