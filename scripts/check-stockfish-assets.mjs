import { stat, access } from 'node:fs/promises';
import { resolve } from 'node:path';
const directory=resolve('public/stockfish');
for (const [name,minimum] of [['stockfish-19-lite-single.js',10000],['stockfish-19-lite-single.wasm',100000],['Copying.txt',10000]]) {
  const path=resolve(directory,name);
  await access(path);
  const info=await stat(path);
  if (info.size<minimum) throw new Error(name+' looks incomplete. Run npm install to copy Stockfish assets.');
}
console.log('Stockfish worker, WASM binary and GPL-3.0 licence are present.');
