import { readFileSync, writeFileSync, readdirSync, mkdirSync, existsSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { zipSync, unzipSync } from 'fflate';
import { Resvg } from '@resvg/resvg-js';
import { resources } from './bundle.mjs';
import { optimizeToolbarPNG } from './toolbar-png.mjs';

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const lock = existsSync('package-lock.json') ? JSON.parse(readFileSync('package-lock.json', 'utf8')) : null;
const manifest = JSON.parse(readFileSync('src/mnaddon.json', 'utf8'));

if (manifest.version !== pkg.version || (lock && (lock.version !== pkg.version || lock.packages?.['']?.version !== pkg.version))) {
  throw new Error('package.json / package-lock.json / src/mnaddon.json 版本不一致');
}

const release = process.argv.includes('--release');
if (release && pkg.version === '0.0.0') {
  throw new Error('请等待用户指定正式版本后再构建正式包');
}

const output = release ? `MN Plugin Market-v${pkg.version}.mnaddon` : 'MN Plugin Market Test.mnaddon';
if (release && existsSync(output)) {
  throw new Error('正式包已存在，禁止覆盖：' + output);
}

const result = await resources();
const write = (path, bytes) => {
  const at = path.lastIndexOf('/');
  if (at >= 0) mkdirSync(path.slice(0, at), { recursive: true });
  writeFileSync(path, bytes);
};

write('src/icon.png', optimizeToolbarPNG(new Resvg(readFileSync('assets/icon.svg', 'utf8')).render().asPng()));
write('src/icon-update.png', optimizeToolbarPNG(new Resvg(readFileSync('assets/icon-update.svg', 'utf8')).render().asPng()));

const closeSvg = readFileSync('assets/close.svg', 'utf8').replace('stroke="currentColor"', 'stroke="#555555"');
write('src/web-dist/toolbar/close@3x.png', optimizeToolbarPNG(new Resvg(closeSvg, { fitTo: { mode: 'width', value: 60 } }).render().asPng()));
write('src/web-dist/market.html', result.marketHTML);

if (existsSync('src/web-dist/Resources.js')) rmSync('src/web-dist/Resources.js', { force: true });

const files = {};
function collect(path, prefix = '') {
  for (const item of readdirSync(path, { withFileTypes: true })) {
    const name = prefix + item.name;
    if (item.isDirectory()) collect(path + '/' + item.name, name + '/');
    else files[name] = new Uint8Array(readFileSync(path + '/' + item.name));
  }
}
collect('src');

for (const required of ['main.js', 'mnaddon.json', 'icon.png', 'icon-update.png', 'web-dist/market.html', 'web-dist/toolbar/close@3x.png']) {
  if (!files[required]) throw new Error('安装包缺少关键文件：' + required);
}
for (const match of readFileSync('src/main.js', 'utf8').matchAll(/JSB\.require\(['"]([^'"]+)['"]\)/g)) {
  if (!files[match[1] + '.js']) throw new Error('入口引用缺失：' + match[1]);
}

const bytes = zipSync(files, { level: 9 });
writeFileSync(output, bytes);

const actual = unzipSync(readFileSync(output));
if (Object.keys(actual).length !== Object.keys(files).length) {
  throw new Error('安装包文件数量不一致');
}
for (const [name, data] of Object.entries(files)) {
  if (!actual[name] || !Buffer.from(actual[name]).equals(Buffer.from(data))) {
    throw new Error('安装包与源码不一致：' + name);
  }
}

console.log(JSON.stringify({
  output,
  version: pkg.version,
  files: Object.keys(files).length,
  bytes: bytes.length,
  sha256: createHash('sha256').update(bytes).digest('hex')
}, null, 2));
