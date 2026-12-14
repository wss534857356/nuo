import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { build } from 'esbuild';

mkdirSync('build', { recursive: true });
const zig = process.env.ZIG || 'zig';
const cc = (...args) => execFileSync(zig, [
  'cc', '-std=c++17', '-O2', '-fno-exceptions', '-fno-rtti', 'scene.cpp', ...args
], { stdio: 'inherit' });

cc('-target', 'wasm32-freestanding', '-nostdlib', '-ffreestanding', '-Wl,--no-entry',
   '-Wl,--export=dispatch', '-Wl,--export=input', '-Wl,--export-memory', '-o', 'build/scene.wasm');
console.log('Built Wasm');
const bundle = await build({
  entryPoints: ['web.mjs'], bundle: true, write: false, minify: true,
  loader: { '.wasm': 'binary' }, define: { 'process.env.NODE_ENV': '"production"' }
});
const html = readFileSync('page.html', 'utf8').replace('<!-- bundle -->',
  () => '<script>' + bundle.outputFiles[0].text + '</script>');
writeFileSync('build/demo.html', html);
console.log('Built standalone browser demo');
for (const target of ['aarch64-ios', 'aarch64-macos', 'aarch64-linux-android']) {
  // CPU-only compile checks. These files are never linked to a UI or SDK.
  cc('-target', target, '-ffreestanding', '-c', '-o', 'build/' + target + '.o');
  console.log('Compiled object only', target);
}
const win = process.platform === 'win32';
const ext = win ? '.dll' : process.platform === 'darwin' ? '.dylib' : '.so';
cc('-shared', '-o', 'build/scene' + ext);
cc('-DWORKER', '-o', win ? 'build/worker.exe' : 'build/worker');
console.log('Built local library and worker');
