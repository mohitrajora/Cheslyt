import { mkdir, copyFile, access } from 'node:fs/promises';
import { resolve } from 'node:path';

const packageRoot=resolve('node_modules/stockfish');
const source=resolve(packageRoot,'bin');
const target=resolve('public/stockfish');
await mkdir(target,{recursive:true});
for (const filename of ['stockfish-19-lite-single.js','stockfish-19-lite-single.wasm']) {
  const from=resolve(source,filename);
  await access(from);
  await copyFile(from,resolve(target,filename));
}
await copyFile(resolve(packageRoot,'Copying.txt'),resolve(target,'Copying.txt'));
console.log('Copied Stockfish 19 lite single-threaded WASM engine and GPL-3.0 licence.');
