import { build } from 'esbuild';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(path, 'utf8');
const safe = text => text.replace(/<\/script/gi, '<\\/script');
const escapeHTML = text =>
  String(text).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

export async function resources() {
  const manifest = JSON.parse(read('src/mnaddon.json'));
  const result = await build({
    entryPoints: ['web/src/market.js'],
    bundle: true,
    write: false,
    format: 'iife',
    target: 'safari15',
    charset: 'utf8',
    legalComments: 'none'
  });
  const styleText = read('web/src/market.css');
  const iconSVG = read('assets/icon.svg');
  const marketHTML = read('web/src/market.html')
    .replaceAll('__MNPM_ABOUT_NAME__', escapeHTML(manifest.title))
    .replaceAll('__MNPM_ABOUT_VERSION__', escapeHTML(manifest.version))
    .replaceAll('__MNPM_ABOUT_AUTHOR__', escapeHTML(manifest.author))
    .replaceAll('__MNPM_ABOUT_ID__', escapeHTML(manifest.addonid))
    .replace('<!-- MNPM_ABOUT_ICON -->', () => iconSVG)
    .replace('/* MNPM_STYLE */', () => styleText)
    .replace('/* MNPM_APP */', () => safe(result.outputFiles[0].text));

  return { marketHTML };
}
