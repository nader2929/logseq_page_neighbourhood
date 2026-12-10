#!/usr/bin/env bash
# Rebuilds the plugin SDK (@logseq/libs) from a Logseq OG checkout's libs/src
# and vendors it into vendor/logseq-libs.
#
# Why not the npm package: @logseq/libs@0.0.17 is a prebuilt bundle with
# DOMPurify 2.3.8 and lodash-es 4.17.21 compiled in (both have published
# advisories), and it predates this fork's own SDK changes (e.g. the fetch
# bridge added for Electron 43). Building from libs/src with patched
# dependencies fixes both, without touching libs/ itself.
#
# Usage: scripts/vendor-sdk.sh <path-to-logseq-og-checkout>
#    or: LOGSEQ_OG_REPO=<path> scripts/vendor-sdk.sh
# Needs Node + npm. Build against the checkout of the Logseq version you run.
set -euo pipefail

LOGSEQ_REPO="${1:-${LOGSEQ_OG_REPO:-}}"
if [[ -z "$LOGSEQ_REPO" || ! -d "$LOGSEQ_REPO/libs/src" ]]; then
  echo "usage: $0 <path-to-logseq-og-checkout>   (or set LOGSEQ_OG_REPO)" >&2
  echo "The checkout must contain libs/src." >&2
  exit 1
fi

DOMPURIFY_VERSION="3.5.0"
LODASH_ES_VERSION="4.18.1"
# libs pins TypeScript 4.7, which can't parse current @types/node.
TYPESCRIPT_VERSION="5.4.5"

PLUGIN_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LIBS_DIR="$(cd "$LOGSEQ_REPO/libs" && pwd)"
OUT_DIR="$PLUGIN_DIR/vendor/logseq-libs"
BUILD_DIR="$(mktemp -d)"
trap 'rm -rf "$BUILD_DIR"' EXIT

echo "Building SDK from $LIBS_DIR in $BUILD_DIR"
cp -r "$LIBS_DIR"/{src,package.json,tsconfig.json,babel.config.json,webpack.config.js,index.d.ts} "$BUILD_DIR"/
cd "$BUILD_DIR"

node - "$DOMPURIFY_VERSION" "$LODASH_ES_VERSION" "$TYPESCRIPT_VERSION" <<'EOF'
const fs = require('fs')
const [dompurify, lodashEs, typescript] = process.argv.slice(2)
const p = JSON.parse(fs.readFileSync('package.json', 'utf8'))
p.dependencies.dompurify = dompurify
p.dependencies['lodash-es'] = lodashEs
p.devDependencies.typescript = typescript
// dompurify 3 ships its own types; the rest are docs/analysis tooling.
for (const d of ['@types/dompurify', 'typedoc', 'typedoc-plugin-lsp-docs', 'webpack-bundle-analyzer'])
  delete p.devDependencies[d]
fs.writeFileSync('package.json', JSON.stringify(p, null, 2))
EOF
# The analyzer is only referenced from a commented-out plugin line.
sed -i.bak "/require('webpack-bundle-analyzer')/d" webpack.config.js

npm install --no-audit --no-fund
npx tsc                      # emits the .d.ts files into dist/
rm -f dist/*.js
npx webpack --mode production

if ! grep -q "version=\"$DOMPURIFY_VERSION\"" dist/lsplugin.user.js; then
  echo "error: bundle does not contain DOMPurify $DOMPURIFY_VERSION" >&2
  exit 1
fi

rm -rf "$OUT_DIR"
mkdir -p "$OUT_DIR"
cp -r dist index.d.ts "$OUT_DIR"/
find "$OUT_DIR/dist" -name '*.js' ! -name 'lsplugin.user.js' -delete

SOURCE_COMMIT="$(git -C "$LIBS_DIR" rev-parse --short HEAD 2>/dev/null || echo unknown)"
node - "$OUT_DIR" "$SOURCE_COMMIT" <<'EOF'
const fs = require('fs')
const path = require('path')
const [out, commit] = process.argv.slice(2)
const built = JSON.parse(fs.readFileSync('package.json', 'utf8'))
const pkg = {
  name: '@logseq/libs',
  version: `${built.version}-og.${commit}`,
  description: `Logseq OG plugin SDK, built from libs/src at ${commit} by scripts/vendor-sdk.sh`,
  main: 'dist/lsplugin.user.js',
  typings: 'index.d.ts',
  private: true,
  // These are compiled into dist/lsplugin.user.js. They are listed so that
  // npm audit reports on the versions actually bundled (and csstype /
  // eventemitter3 are needed for the type declarations).
  dependencies: built.dependencies,
}
fs.writeFileSync(path.join(out, 'package.json'), JSON.stringify(pkg, null, 2) + '\n')
EOF

echo "Vendored SDK written to $OUT_DIR"
