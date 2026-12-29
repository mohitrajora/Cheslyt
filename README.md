# Cheslyt

**Chess, clearly analysed.** Cheslyt is a focused chess-analysis workspace built with React, Vite and chess.js.

## Deployment

The repository includes `vercel.json` for Vite deployment. Import `mohitrajora/Cheslyt` into Vercel, keep the root directory as `./`, and use the default build/output settings.

## Current milestone
- Responsive analysis workspace and custom chessboard
- Legal move validation, move list, undo, reset and board flip
- FEN position import and PGN import
- SEO-ready page metadata and lightweight branding

## Run locally

```bash
npm install
npm run dev
```

## Build

```bash
npm run build
```

## Roadmap
1. Integrate Stockfish WebAssembly worker and live evaluation/PV.
2. Add PGN file upload, full move navigation and position editor.
3. Add move classification, accuracy and complete game review.
4. Add automated tests, accessibility checks and deployment configuration.

## Engine licensing
Stockfish is distributed under GPL-3.0. Any distributed build that includes Stockfish must comply with the applicable GPL terms and include the required notices/source offer. Review the exact package and engine build before publishing.
