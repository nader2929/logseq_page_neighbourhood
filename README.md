# Page Neighbourhood

A Logseq plugin that shows a small floating panel, top right, with every page
within **N reference hops** of the page you have open (N = 1–5). It targets
Logseq OG (the file-based Logseq) and is built against the OG plugin SDK, which
is vendored in `vendor/logseq-libs` (see [Plugin SDK](#plugin-sdk)).

- **Edges** are Logseq's own stored references (`:block/refs`): `[[links]]`,
  `#tags`, page references in properties, and so on. An arrow **A → B** means
  some block on page A references page B. When two pages reference each other,
  the two arrows curve apart.
- **Walking out** ignores direction: a page is within N hops if there is a
  chain of N or fewer references between it and the open page, whichever way
  they point.
- **Every reference** between the pages found is drawn, not only the ones on
  the way out.
- **Hovering** a page highlights every shortest path between it and the open
  page.
- **Graph / List** toggle: the same data drawn as an interactive force graph or
  as a list grouped by hop distance. In the list, `→ X` means this page links
  to X, `← X` means X links to this page.
- Aliases are merged into their real page.
- Click a page to open it. Shift-click opens it in the right sidebar.

## Build and load

Requires Node ≥ 22.18.

```bash
npm install
npm run build        # type-check + build into dist/
```

In Logseq: **Settings → Advanced → Developer mode** on, then
**Plugins → Load unpacked plugin** and pick this `page-neighbourhood` folder
(the one containing `package.json`).

While developing, `npm run dev` rebuilds `dist/` on every change. Use the
plugin's **Reload** button on the Plugins page to pick up the new build.

## Using it

- The panel opens when you are on a page and hides elsewhere (journals home,
  all pages, whiteboards).
- Toggle it with the toolbar button (hierarchy icon), the command palette
  ("Toggle page neighbourhood panel") or `Mod+Shift+U`. The panel's × also
  turns it off.
- Drag the title bar to move it, drag the bottom-right corner to resize.
  Logseq remembers the position and size.
- The header controls N, the view and whether journal pages are included.
  ⟳ reloads the references. Normally that happens on its own shortly after
  you edit.

## Settings

| Setting | Default | |
|---|---|---|
| Hops (N) | 2 | 1–5 |
| View | graph | `graph` or `list` |
| Include journal pages | off | Journal days link to lots of unrelated pages and quickly flood the neighbourhood. The open page is always included, even if it is a journal. |
| Excluded pages | task markers, priorities, `card`, `contents`, `favorites` | Logseq stores `TODO`/`DONE`/… and `[#A]` priorities as references to built-in pages, which would otherwise connect every task to every other task within two hops. |
| Maximum pages shown | 300 | When more pages are within N hops, the closest ones are kept. Every page kept still has its shortest path back to the open page. |

## How it works

`src/data.ts` loads every page and every (source page, target page) reference
pair in a few Datalog queries via `logseq.DB.datascriptQuery`, and keeps them in
memory. `src/neighbourhood.ts` holds the pure graph logic: alias merging, the
breadth-first walk, and the shortest-path highlight. It has no Logseq or DOM
dependencies, so it is unit tested with Node's test runner (`npm test`).
`src/graphView.ts` (force-graph) and `src/listView.ts` both render the same
`Neighbourhood` object. `src/main.ts` wires up the panel, events and settings.

References are reloaded (debounced) when the database reports changes to
references, page names or aliases, and when you switch graphs.

## Scripts

| | |
|---|---|
| `npm run build` | type-check and build `dist/` |
| `npm run dev` | rebuild `dist/` on change |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | unit tests for the graph logic |
| `scripts/vendor-sdk.sh <logseq-og-checkout>` | rebuild the vendored plugin SDK |

## Plugin SDK

`@logseq/libs` is not installed from npm. It is a local package in
`vendor/logseq-libs`, built from the `libs/src` folder of a Logseq OG checkout
by `scripts/vendor-sdk.sh`. There are two reasons:

- The npm release (`@logseq/libs@0.0.17`) is a prebuilt bundle with
  DOMPurify 2.3.8 and lodash-es 4.17.21 compiled in. Both have published
  advisories, and npm overrides can't replace code that is already bundled.
  The vendored build bundles DOMPurify 3.5.0 and lodash-es 4.18.1.
- Logseq OG has changed the plugin-side SDK since that release (for example
  the fetch bridge added for Electron 43), so the npm package no longer
  matches the app.

The vendored `package.json` lists the dependencies that are bundled, so
`npm audit` reports on the versions actually shipped. To rebuild it, for
example after updating Logseq OG:

```bash
scripts/vendor-sdk.sh ~/path/to/logseq-og    # or: LOGSEQ_OG_REPO=… scripts/vendor-sdk.sh
npm install
npm run build
```

Commit the regenerated `vendor/logseq-libs` along with the change.
