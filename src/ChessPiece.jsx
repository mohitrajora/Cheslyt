import React from 'react';

// Original Cheslyt vector silhouettes. The artwork is dedicated to the public domain; see public/pieces/LICENSE.txt.
const SHAPES = {
  p: <><circle cx="32" cy="15" r="7"/><path d="M22 27c0-5 4-8 10-8s10 3 10 8l-3 7c-1 3 2 6 5 9l4 8H16l4-8c3-3 6-6 5-9z"/></>,
  n: <><path d="M18 52c2-7 4-12 11-17l-5-9 7-12 7 5 1-10 9 4 7 15-7 6-1 10 6 8z"/><path d="M28 29c6 1 11 0 15-3l5 7c-5 5-12 7-20 5z"/><circle cx="40" cy="22" r="1.7" fill="var(--piece-eye,#273b31)" stroke="none"/></>,
  b: <><path d="M32 8c-7 2-11 8-9 14 1 5 5 8 9 11 4-3 8-6 9-11 2-6-2-12-9-14z"/><path d="M23 30c-1 7-7 12-9 19h36c-2-7-8-12-9-19-6 3-12 3-18 0z"/><path d="M27 13l10 13"/></>,
  r: <><path d="M14 10h9v8h6v-8h7v8h6v-8h8v17H14z"/><path d="M19 28h26l-2 19H21z"/></>,
  q: <><circle cx="15" cy="14" r="4"/><circle cx="32" cy="9" r="4"/><circle cx="49" cy="14" r="4"/><path d="M13 20l7 7 12-13 12 13 7-7-5 25H18z"/></>,
  k: <><path d="M28 5h8v8h8v6h-8v8h-8v-8h-8v-6h8z"/><path d="M20 31h24l-2 16H22z"/></>,
};

export function ChessPiece({ color, type }) {
  const light = color === 'w';
  return (
    <svg
      className={'piece-svg ' + (light ? 'piece-white' : 'piece-black')}
      viewBox="0 0 64 64"
      role="img"
      aria-label={(light ? 'White ' : 'Black ') + ({k:'king',q:'queen',r:'rook',b:'bishop',n:'knight',p:'pawn'}[type] || 'piece')}
    >
      <g className="piece-silhouette" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round">
        {SHAPES[type]}
        <path d="M17 51h30l3 7H14zM22 47h20l-2 4H24z"/>
      </g>
    </svg>
  );
}
