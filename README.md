# Cheslyt

**Understand the game. Find the next move.** Cheslyt is a browser-based chess study workspace built with React, Vite, chess.js and Stockfish 19 WebAssembly.

## Two focused workflows

### Analyze your game
- Load recent public standard-chess games with a Chess.com or Lichess username.
- Import one game or a multi-game collection from PGN text, a .pgn file or drag-and-drop.
- Review every move with Stockfish, with a suggested alternative and estimated centipawn loss.
- See separate estimated accuracy scores for White and Black.
- Move labels include Brilliant, Best, Excellent, Good, Inaccuracy, Mistake and Blunder. Brilliant labels use a conservative heuristic; all move grades and accuracy figures are Cheslyt estimates, not official platform scores.

### Guess the next move
- Load a PGN and step through the game to any position.
- See which side is to move.
- Calculate the engine's strongest continuation and follow the arrow on the board.
- Click the arrow or use the play control to make the suggested move.

## Privacy and platform access

Stockfish runs in the browser on the visitor's device. Username import requests only public game data from the selected platform; no passwords or account tokens are requested. Other chess sites can be imported through PGN.

Cheslyt is an independent project and is not affiliated with, endorsed by, or sponsored by Chess.com or Lichess. Platform names are used only to identify compatible public game sources. Cheslyt uses its own interface, board palette and move indicators.

## Run locally

Requires Node.js 22.12 or newer.

~~~sh
npm ci
npm run dev
~~~

The install lifecycle copies the single-threaded Stockfish worker, WebAssembly binary and GPL-3.0 licence from the pinned npm package into public/stockfish/.

## Test and build

~~~sh
npm test
npm run build
npm run preview
~~~

The build verifies that the engine worker, WASM binary and licence are present before Vite runs.

## Deployment

Vercel is configured to install dependencies, run npm run build, and publish the dist directory. Subsequent pushes to the connected main branch deploy automatically.

## Third-party engine and licensing

Stockfish.js 19.0.2 is used under **GNU General Public License v3.0**. The full GPL text is copied to /stockfish/Copying.txt during install and linked in the site footer.

- Package: https://www.npmjs.com/package/stockfish/v/19.0.2
- Browser engine source: https://github.com/nmrugg/stockfish.js/tree/v19.0.2
- Upstream engine: https://github.com/official-stockfish/Stockfish
- Licence: https://www.gnu.org/licenses/gpl-3.0.html

Original inline SVG chess-piece artwork is dedicated to the public domain under CC0 1.0; see public/pieces/LICENSE.txt.

See THIRD_PARTY_NOTICES.md.
