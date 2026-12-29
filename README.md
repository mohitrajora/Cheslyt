# Cheslyt

**Chess, clearly analysed.** Cheslyt is a browser-based chess analysis workspace built with React, Vite, chess.js and Stockfish 19 WebAssembly.

## Features

- Interactive legal-move chessboard with click-to-move and drag-and-drop
- Three distinct work modes: Guess the Next Move (clickable best-move arrow), Analyse Position (evaluation and three engine lines), and Game Review
- Board orientation and a manual position editor
- FEN import/export and PGN paste/file import/download
- Move-by-move navigation and reset controls
- Stockfish 19 browser worker with live evaluation and up to three principal variations
- Game review with move grades and an explicitly approximate accuracy estimate
- Responsive layout and search/social metadata

## Run locally

Requires Node.js 20 or newer.

```sh
npm install
npm run dev
```

The install lifecycle copies the single-threaded Stockfish worker, WebAssembly binary and GPL-3.0 licence from the pinned npm package into `public/stockfish/`. The lite single-threaded engine runs on static hosts without cross-origin-isolation headers.

## Test and build

```sh
npm test
npm run build
npm run preview
```

The build verifies that the engine worker, WASM binary and licence are present before Vite runs.

## Deployment

Vercel is configured to install dependencies, run `npm run build`, and publish the `dist` directory. Import `mohitrajora/Cheslyt` in Vercel and deploy the `main` branch. Subsequent pushes to the connected branch deploy automatically.

## Third-party engine and licensing

Stockfish.js 19.0.2 is used under **GNU General Public License v3.0**. Cheslyt serves the engine worker and WASM file separately from the app bundle. The full GPL text is copied to `/stockfish/Copying.txt` during install and linked in the site footer.

- Package: https://www.npmjs.com/package/stockfish/v/19.0.2
- Browser engine source: https://github.com/nmrugg/stockfish.js/tree/v19.0.2
- Upstream engine: https://github.com/official-stockfish/Stockfish
- Licence: https://www.gnu.org/licenses/gpl-3.0.html

See [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md). Preserve corresponding source and licence obligations when redistributing modified engine assets.
