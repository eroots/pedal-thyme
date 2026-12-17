# Developer guide

Pedal Thyme is written in TypeScript and built with Vite into a single self-contained HTML file. There
is no server and no framework: the UI is plain DOM, SVG and canvas.

## Setup

You need [Node.js](https://nodejs.org/) (the LTS version).

```bash
npm install
npm run dev        # development server at http://localhost:5173 (hot reload)
npm test           # unit tests (Vitest)
npm run typecheck  # tsc --noEmit
npm run build      # type-checks, then writes dist/pedal-thyme.html
```

`npm run build` produces `dist/pedal-thyme.html`, with everything inlined: scripts, styles, web
workers and PDF.js. The source entry stays `index.html`; a small plugin in `vite.config.ts` renames
the output.

## Code layout

| Path | Contents |
|---|---|
| `src/core/` | Complex numbers, units and engineering notation, E-series, pot tapers, source/load terminations, measurements |
| `src/engine/` | Netlist format; MNA small-signal solver (with Zin/Zout); DC operating point and linearisation; time-domain (DK-method) simulation; op-amp, diode and transistor models; signal chains; SPICE export |
| `src/schematic/` | Schematic JSON format, part library and symbols, SVG renderer, netlist extraction and electrical rule check, sanitising of untrusted files, a builder DSL |
| `src/topologies/` | The Playground catalogue: each topology's parts, schematic (its netlist is extracted from the drawing), metrics and design solver |
| `src/playground/` | Playground state, analysis, design search and UI |
| `src/builder/` | Pedal Builder and Pedalboard: document operations, wire router, canvas editor, tabs, files and folder, trace overlay, simulation and sound panels |
| `src/vero/` | Veroboard layouts: what goes on the board (`spec.ts`: footprints, pinouts, op-amp packages, pads), the board model and its independent checker (`board.ts`), the annealing layout generator (`generate.ts`, run in `vero.worker.ts`), which layouts to offer (`choose.ts`), layouts kept with a schematic (`saved.ts`) and the drawing (`render.ts`) |
| `src/ltspice/` | LTspice `.asc` import and export, and symbol pin tables generated from LTspice's library |
| `src/audio/` | Test signals, spectrum and THD analysis, WAV export, render worker, rail-clipping checks, the NAM capture player and its library |
| `src/ui/` | Shared UI pieces (Bode plot, oscilloscope, downloads, help), and `logo/`: the logo, the name and the tab icon as SVG |
| `assets/logo.svg` | The logo artwork as exported from CorelDRAW. `python scripts/make-logo.py` (needs fontTools and Windows' Bahnschrift) remakes `src/ui/logo/` from it: lettering turned into shapes, colours taken from the page |
| `tests/` | Unit tests. `legacy.ts` keeps the original closed-form H(s) of the Playground topologies as oracles for their netlists; `fixtures/compat/` holds files saved by each release |
| `third-party/` | Licence texts of bundled or adapted third-party code |

## How it works

**One circuit description.** Every circuit, including each Playground topology, is a schematic of
parts, pins and wires. `src/schematic/extract.ts` turns the drawing into a netlist (union-find over
pins, wire endpoints and net labels) and runs the electrical rule check. Each part's library entry
(`src/schematic/library.ts`) says which netlist elements it becomes.

**Veroboard layouts** (`src/vero/`). `boardSpec` lists what the board must make: each part's footprint
and the net of each lead (op-amps packed two to a dual DIP, with their implied supply pins), plus a pad
per net that reaches an off-board part, and each part's place in the signal path (steps from the input
against steps to the output). `generateLayout` places the parts by simulated annealing on the
hole grid: a candidate's copper follows from its leads (strips cut between leads of different nets),
each net's pieces are joined by the shortest vertical links (which may run under a chip, where no part
may go), and the score adds rule breaks, unjoined
nets, links, cuts, board size, stretched capacitors and parts out of signal order (ground and supply
preferring the bottom and top strips). A profile sets what board size means: fewest holes, fewest
strips, or fewest links. Besides single-part moves, a step may move a part with its neighbours or open
or close a whole strip or column. Links are estimated (with each net's spread as their length) for the
first part of the run and routed for real after; a run that ends with a net it can't link is followed
by another. The panel runs a seed per worker, rotating the profiles, and `chooseLayouts` offers up to
three different verified layouts. For each layout, `checkBoard` works out the
connectivity from scratch (strips, cuts, links) and compares it with the spec, so a layout is only
called verified if every net is whole and no two nets touch.

Verified layouts are kept with the schematic (`vero` in the project file and the session). `saved.ts`
stores the board alone: parts by id, pad holes, links and cuts, not net names, which change with edits.
`restoreLayout` rebuilds a layout against the current spec, placing each pad by the net on its copper and
working out each link's net from the copper, then runs `checkBoard`. So the check on load and after each
edit is the same one as after generating, and a layout that no longer matches is not shown. The next
seed is kept too, so searching again after a reload finds new layouts. `sanitizeLayouts` checks a file's
layouts; links must be straight, or `linkBody` would never reach the end.

**Small-signal analysis** (`src/engine/mna.ts`). Modified nodal analysis at each frequency:
- R, C and L, independent and controlled sources;
- Pots and rheostats (value, taper, rotation);
- Switches;
- Ideal op-amps (nullors) and macromodels (open-loop gain, GBW pole, input and output resistance).

**DC operating point** (`src/engine/dc.ts`). Newton–Raphson with junction limiting, falling back to
gmin stepping, then source stepping. Op-amp input bias currents are included. `linearize.ts` then
replaces each nonlinear device with its small-signal equivalent at that bias:
- Diodes become r_d;
- BJTs become four VCCSs plus Cje and Cjc;
- JFETs and MOSFETs become g_m, r_ds and their capacitances.

**Time domain** (`src/engine/transient.ts`). The nodal DK method:
- Trapezoidal companion models at the audio rate × oversampling (2, 4 or 8×, with windowed-sinc
  resampling);
- Everything linear is folded into a few matrices once;
- Each step is a small Newton solve over the controls of the nonlinear parts only (diodes, BJTs,
  JFETs, MOSFETs and op-amps);
- Op-amps have a slew-limited input stage into a damped integrator, and an output that saturates
  softly at the supply rails, less each model's headroom;
- The run starts from the DC operating point;
- Rendering runs in web workers.

**Signal chains** (`src/engine/chain.ts`). Pedals are joined into one netlist: upstream pedals'
nodes are prefixed, each output is wired to the next pedal's input (so inter-pedal loading is
real), and each op-amp keeps its own pedal's supply rails.

**Amp captures** (`src/audio/nam.ts`). A WaveNet player written after NeuralAmpModelerCore (MIT):
- Ungated layers, per-layer kernels and dilations, bottleneck, layer 1×1 and head kernel;
- SlimmableContainer files (the full-size model is used);
- Unsupported features (gating, FiLM, LSTM) are refused rather than guessed.

Pedal volts are scaled to the capture's digital level using its `input_level_dbu`.

## Accuracy

Cross-checks against LTspice 24:

- **Import connectivity:** Checked against LTspice's own netlister on 158 example schematics
  (3,969 pins), with no differences.
- **Exported schematics:** Every template and Playground circuit runs in LTspice without warnings.
  |H| at 100 Hz, 1 kHz and 10 kHz matches to 0.00 dB for passive, op-amp and MOSFET circuits.
  - BJT circuits differ by 0.6–3.5 dB, because LTspice's 2N3904 model has more parameters (Ikf,
    Ise/Ne, Rb …) than the Ebers–Moll model used here.
  - The TS differs by 0.15 dB at 10 kHz, from diode junction capacitance.
- **Small-signal transient vs AC:** Within 0.25 dB for every template.
- **1 kHz, 100 mV transient vs LTspice `.four`:**

  | Template | THD, Pedal Thyme / LTspice | Notes |
  |---|---|---|
  | TS | 20.95 / 21.04 % | Same fundamental |
  | MOSFET booster | 0.26 / 0.28 % | Same fundamental |
  | Fuzz Face | 129 / 136 % | Fundamental within 0.2 % |
  | Zendrive | similar | Fundamental 1.4 dB apart |
  | RAT | | Fundamental 0.9 dB apart; Pedal Thyme models the LM308's slew limit and the exported macromodel doesn't |

- **NAM player:** The weight counts match each file's layout. Each file's 3- and 8-channel
  submodels agree to an ESR of 0.0005–0.03. A sample-exact comparison with the NAM plugin hasn't
  been done.

## Security model

The built file is meant to be shared and to open files from strangers.
- **No network.** A Content Security Policy (added at build time in `vite.config.ts`) allows only
  inline scripts and styles, `blob:` workers and `data:`/`blob:` media. `connect-src` and every
  other source is `'none'`.
- **Untrusted files.** `src/schematic/sanitize.ts` rebuilds every schematic and board read from a
  file or storage, field by field with checked types. Unknown fields are dropped. All text is
  escaped before it reaches the DOM. PDFs are rendered by PDF.js, which doesn't run their scripts,
  with XFA and WebAssembly off. Its JavaScript image decoders (fax, JBIG2 and JPEG 2000 scans) are
  bundled: the `pdf-decoders` plugin in `vite.config.ts` points PDF.js at them instead of a URL.
- **No bundled captures.** NAM files are loaded by the user and kept in IndexedDB.

Keep these properties when adding features: no `innerHTML` with unescaped text, no network APIs,
and new file fields added to the sanitiser.

## Files and storage

| What | Where |
|---|---|
| Pedal | `.pfl.json` file: the schematic, simulation settings and trace picture |
| Pedalboard | `.pfl-board.json` file: each pedal's file name, order and on/off, the mode, and a copy of each schematic |
| Open tabs, the current board, settings | `localStorage` |
| Trace pictures, folder handles, amp captures | IndexedDB |

Storage keys and file kinds still carry the project's earlier name (`pedal-filter-lab.*`,
`pedal-filter-lab/builder-project`, `pedal-filter-lab-board`). They're kept so existing work keeps
opening; don't rename them.

## Compatibility

`tests/compat.test.ts` opens every file in `tests/fixtures/compat/v*/`, so a change that would stop
files saved by an earlier release from opening fails the tests. When a file format changes, add a
migration rather than breaking old files.

## Making a release

1. Set `version` in `package.json` (it's shown in the app's footer).
2. Run `npm test`, then `npm run build`.
3. Add files saved with this release to `tests/fixtures/compat/v<version>/`: a schematic, a block, a
   pedalboard, and anything else people save.
4. Commit, tag (`git tag v<version>`) and push the commit and the tag.
5. The **Release** workflow (`.github/workflows/release.yml`) checks the tag matches `package.json`,
   runs the tests, builds, and creates a **draft** release with `pedal-thyme.html` and
   `pedal-thyme.html.sha256` attached and the checksum in its notes (versions below 1.0 are marked
   as pre-releases). Add release notes and publish it.

The **Tests** workflow (`.github/workflows/ci.yml`) type-checks, tests and builds every push to `main`
and every pull request.

`npm run build` writes the checksum beside the app (`dist/pedal-thyme.html.sha256`). Use the one the
Release workflow makes: a build on another computer can differ (line endings, for example).

## The library site (prototype)

`site/` is a second, read-only page built on the same engine, for a web host: one phone-first page that
explains the pedal library, lists the pedals (picture, price, status, part substitutions), lets visitors
turn their knobs and compare or stack their response, and has a request form. It has no editor, sound,
files or storage, and never draws a schematic (the schematics are in the page's script, so they can still
be extracted). The request form is the one thing sent anywhere: to the site's Worker, which e-mails it on.

- `npm run site:dev` serves it on port 5174; `npm run site:build` writes ordinary static files to `dist-site/`.
- `npm run site:deploy` builds it and uploads `dist-site/` to Cloudflare with `wrangler deploy`: the
  Worker `rooted-audio-library` (`wrangler.jsonc`), which serves those files. Its custom domain
  is set in the Cloudflare dashboard and a deploy leaves it alone. The first run opens a browser to
  sign in to Cloudflare. Build here, not on the host: the library folder isn't in the repo, so a build
  on the host would show the samples.
- The Worker's own code (`worker/index.ts`) runs only for `/api/`: the request form posts to
  `/api/request`, and it e-mails the request through Cloudflare Email Routing (the `send_email` binding)
  from `CONTACT_FROM` to `CONTACT_TO`, with Reply-To set to the visitor. `worker/mail.ts` checks the
  request and writes the e-mail (the page runs the same checks first). Spam is stopped by a hidden field
  only bots fill in and by Cloudflare Turnstile, loaded once a visitor starts on the form: its site key is
  `PEDAL_TURNSTILE_SITE_KEY` in `.env.local` (Cloudflare's test key without it), its secret the Worker's
  `TURNSTILE_SECRET`. `CONTACT_TO` and `TURNSTILE_SECRET` are secrets (`wrangler secret put …`), not in
  the repo. Email Routing must be on for the domain, with `CONTACT_TO` verified there.
- The form needs the Worker: under `site:dev` it can't send. To try it, `site:build` and then
  `wrangler dev` (port 8787), which uses `.dev.vars` (not committed: `CONTACT_TO` and Turnstile's test
  secret `1x0000000000000000000000000000000AA`) and writes each e-mail to a file under `.wrangler/`
  instead of sending it.
- Its content is a library folder outside the repo, named by `PEDAL_LIBRARY` in `.env.local` (not
  committed); without it the samples in `site/sample-library/` are used. The folder has one folder per
  physical pedal under `pedals/`: `pedal.json`, a `.pfl.json` saved from the Builder, and `photos/`
  (`main.*` first). The folder name is the pedal's id in links. `site/site.json` holds the site's
  settings: its title, the weekly fee and cap as shares of the price, and where requests go.
- What a shared link or a search result shows is the page's own title, description and Open Graph tags
  (`site/index.html`, with the site's address), and `share.jpg`: three pedal photos side by side, made at
  build time (`shareImage` in `site/library-plugin.mjs`): the first three on the shelf, whose order
  (`site/shelf.ts`) puts the pedals marked `featured` (the inventory app's Featured tick) first.
- `show_prices: false` in `site.json` gives the site without prices or fees (they are left out of its
  files too): it explains what each status means instead. `?prices=off` shows that on a site with prices.
- Card photos are cropped around the pedal (`site/photo-frame.mjs`) so each sits in the same place at the
  same size. It finds the enclosure against the backdrop: the pedal upright in the middle, a plain
  backdrop reaching both sides. A photo it can't read that way is shown uncropped from its middle.
- `pedal.json`: `name` (what it is based on), `alias` (its own name, then the title), `type`, `category`, `tags`,
  `summary`, `description`, `substitutions`, `price`, `weekly_fee` (else the site's share of the price,
  to the dollar), `status` (available / on loan / sold / on my pedalboard) and `power`. `build`, `serial` and `id` are the
  inventory's and are not published; `"published": false` leaves a pedal out. The inventory app writes
  these files (its Publish to Website), with its schematic as `schematic.pfl.json`, which wins over others.
- Another build of the same pedal can share its card: `card_with` in its `pedal.json` names the card's
  folder (the inventory app's "Same card as"). The card keeps its own pedal's text, price and curve, says
  the best status among its builds (available, on loan, pedalboard, sold) and leads with the photo of a
  build that has it; among several, the one with `card_lead`, else the card's own. Every photo then
  carries its build's status, shown on it in the details (`shareCards` in `site/library-plugin.mjs`).
  The joined builds' folder names still open the card in `?show=` links.
- `site/library-plugin.mjs` reads the folder into `virtual:pedals`, keeping only each schematic's name and
  drawing, and resizes the pictures with `sharp` (cached in `node_modules/.cache/pedal-site`; the camera's
  own data is dropped). It is plain JavaScript so the build doesn't need Node's type definitions.
- The address holds the comparison, so other pages can link to it: `?pedals=big-muff,zendrive` (in
  order), `&off=zendrive` (bypassed), `&mode=stack`; `?show=big-muff` opens a pedal's details. There is no
  guitar or amp: the source is ideal and the output unloaded, so the curves are the pedals alone.
- The pedals are one shelf in order of kind (effect type). Only kinds that shape tone get EQ curves and
  the comparison: overdrive, distortion, fuzz, preamp and EQ (`hasCurve` in `site/kinds.ts`). Their cards
  show the curve at noon relative to its own peak over 24 dB; a card of any other kind says what the kind
  does instead (`KIND`), whether or not it has a schematic.
- Its look (warm paper, teal; evening colours in dark mode) overrides the app's palette in `viewer.css`.
  The two fonts, Barlow for headings and Literata for text (both SIL OFL), come from `@fontsource` and are built into
  the site's own files. The page's security policy (`vite.site.config.ts`) allows only its own files,
  plus Cloudflare Web Analytics, which the host adds to count visits (no cookies), and Turnstile's
  script and frame for the form.
- `site/ideas.html` (dev server only, `/ideas.html`) holds layout mock-ups: D3, row cards with a bigger
  curve, is kept there as an alternative layout.
- `site/viewer.ts` has its own small UI and reuses `board.ts`, `sim.ts`, `frontpanel.ts` and `plot.ts`;
  it does not import the app's `boardui.ts`.

## Third-party code

| Code | Licence | How it's used |
|---|---|---|
| [PDF.js](https://github.com/mozilla/pdf.js) (`pdfjs-dist`) | Apache 2.0 | Bundled into the built file, for the trace overlay, with its image decoders from PDFium (BSD 3-clause) and OpenJPEG (BSD 2-clause) |
| [NeuralAmpModelerCore](https://github.com/sdatkinson/NeuralAmpModelerCore) | MIT | `src/audio/nam.ts` follows its WaveNet layout and arithmetic |

The licence texts are in `third-party/`, and the build puts them in the app's footer under
**Third-party licences**.
