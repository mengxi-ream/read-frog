# README feature banners

These scripts make the banner above each feature in the README files. Each README language has its own set:

- `README.md` uses `assets/readme/en/<id>.webp`.
- `readmes/README.<locale>.md` uses `assets/readme/<locale>/<id>.webp`.

Each banner is 1440×480 CSS pixels, saved at 2× as WebP.

## What the banners show

- **Real extension UI.** The dictionary, sentence analysis, improve writing, selection translation, annotation mode and EPUB lookup banners are screenshots of the production build. `capture/capture.mjs` installs the build in Chrome for Testing and sets the interface language and the target language. The built-in actions get their answers from `capture/mock-llm.mjs`, so every run gives the same text. Selection translation uses Microsoft Translator, which is a live service.
- **Real website UI.** The flashcard banner rebuilds the review page with the website's compiled CSS. The card is the real "dictionary cloze" template, drawn by the monorepo's card engine (`capture/review.mjs`).
- **Drawn banners.** Bilingual mode, context, subtitles, PDF, TTS and providers are HTML in `build.mjs`. The style follows the Linear changelog: a flat dark background, gray UI, and color only on icons. Interface strings still come from the extension and website message files.

## Before you run

1. Build the extension: `pnpm build`. The scripts use `.output/chrome-mv3`. To use a different build, set `BANNER_EXTENSION_DIR`.
2. Build the website in the monorepo: `pnpm build:www`. The scripts use the website's messages, CSS and card engine. If the monorepo is not at `../read-frog-monorepo`, set `WXT_MONOREPO_PATH`, as for `pnpm dev:local`.
3. Install Chrome for Testing: `npx @puppeteer/browsers install chrome@stable --path ~/.cache/puppeteer`. To use a different binary, set `CHROME_PATH`.
4. Install this folder's dependencies: `pnpm --dir scripts/readme-banners install`. This folder is its own small workspace, so the install does not change the extension's dependencies.
5. Run on macOS. The Chinese, Japanese and Korean banners use macOS system fonts (PingFang, Songti, Hiragino, Apple SD Gothic Neo).

## Run

```sh
node scripts/readme-banners/run.mjs                    # all README languages
node scripts/readme-banners/run.mjs ja ko              # only these languages
node scripts/readme-banners/run.mjs ja --skip-capture  # reuse the captures, rebuild and render only
```

Use `--skip-capture` after you change only `build.mjs` or the text in `locales.mjs`.

To check the result, open `scripts/readme-banners/.output/banners-<locale>.html`. It shows all the banners for that language on one page. The files in `.output/` are not committed.

## Add a README language

1. Make sure the extension and the website support the language. The scripts read `src/locales/<ui>.yml` (through the build) and `apps/www/messages/<www>.json`.
2. In `locales.mjs`:
   - Add a `META` entry: `ui` is the extension interface language, `target` is the language that pages are translated into, `www` is the website messages file, and `lang` is the HTML language.
   - Add an `L` entry. These labels appear only in the banners.
   - If the target language is new, add a `T` entry. Copy an existing entry and translate each string. `T` holds the translated article, subtitle, PDF and EPUB text, and the mock LLM answers. If the script needs a system font, set `sans` and `serif`.
3. Run `node scripts/readme-banners/run.mjs <locale>`.
4. Open `.output/banners-<locale>.html` and check each banner:
   - Text with the `data-fit` attribute (context results, PDF blocks) shrinks to fit its box. `render.mjs` prints a warning when the text still does not fit.
   - If other text overflows, use a shorter translation in `T`.
5. In the new README, add the image references at the end. Copy the `<!-- Feature images -->` block from another README and change the folder name.

## Change a banner

- Each banner is a `<section class="stage" id="…">` in `build.mjs`. `render.mjs` saves every stage, and the stage id becomes the file name.
- To add a real UI capture, add a scenario to `capture/capture.mjs`. It saves PNG files to `.output/shots/<locale>/`, and `build.mjs` places them.
- After the extension or website UI changes, run all languages again, so that every README shows the same UI.

## Top banner

The first image in every README is the top banner: the name and one line on the left, and cards for the main features and the sites Read Frog works on. It is plain HTML in `hero/`:

- `hero/en.html` makes `assets/banner.webp`. `README.md` and the Spanish, Japanese, Korean, Russian, Turkish and Vietnamese READMEs use it.
- `hero/zh.html` makes `assets/banner-zh.webp`. The Simplified and Traditional Chinese READMEs use it.

To check a change, open the HTML file in Chrome. To render both banners:

```sh
node scripts/readme-banners/hero.mjs
```

This needs steps 3 to 5 of "Before you run", and the network, because Inter loads from Google Fonts. Each banner is 1280×640 CSS pixels, saved at 2× as WebP at quality 94. A lower quality smooths away the film grain.

The script also writes to `.output/hero/`:

- `banner.png` and `banner-zh.png`: the same images without loss. Compare them with the WebP files after you change the design.
- `social-preview-en.jpg` and `social-preview-zh.jpg`: the banner at 1280×640 as JPEG, under GitHub's 1 MB limit. GitHub does not read the social preview from the repository. To change it, upload `social-preview-en.jpg` by hand in the repository settings, under General → Social preview.
