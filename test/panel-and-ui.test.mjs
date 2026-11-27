import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { resources } from '../scripts/bundle.mjs';
import { createMarketHarness, buildAddonBuffer } from './support.mjs';

const flush = () => new Promise(resolve => setImmediate(resolve));

async function mountPanel(t, h) {
  const docs = [];
  let controller;
  h.context.UIWebView.prototype.loadHTMLStringBaseURL = function (html) {
    const view = this;
    const dom = new JSDOM(html, {
      runScripts: 'dangerously',
      beforeParse(window) {
        window.matchMedia = () => ({ matches: false });
        const origAppend = window.HTMLElement.prototype.appendChild;
        window.HTMLElement.prototype.appendChild = function (node) {
          const res = origAppend.call(this, node);
          if (node && node.tagName === 'IFRAME' && typeof node.src === 'string' && node.src.startsWith('mnmarket://')) {
            const prev = h.context.self;
            h.context.self = controller;
            try {
              controller._methods.webViewShouldStartLoadWithRequestNavigationType(controller.webView, { URL: { absoluteString: node.src } });
            } finally {
              h.context.self = prev;
            }
          }
          return res;
        };
      }
    });
    docs.push(dom);
    this.dom = dom;
    queueMicrotask(() => {
      if (view.delegate !== controller) return;
      const prev = h.context.self;
      h.context.self = controller;
      try { controller._methods.webViewDidFinishLoad(view); } finally { h.context.self = prev; }
    });
  };
  h.context.UIWebView.prototype.evaluateJavaScript = function (code, cb) {
    this.scripts.push(code);
    const val = this.dom ? this.dom.window.eval(code) : true;
    if (cb) cb(val);
    return val;
  };
  controller = h.context.MNPMPanel.create({ window: 'main-win', marketMainPath: '/ext/cn.marginnote.mn-plugin-market' });
  h.context.MNPMPanel.show(controller);
  await flush();
  await flush();
  t.after(() => {
    h.context.MNPMPanel.dispose(controller);
    docs.forEach(d => d.window.close());
  });
  return { controller, doc: controller.webView.dom.window.document };
}

test('浮动面板可打开渲染市场页面，安全过滤 README 中的恶意脚本，并完成仓库追踪与备注保存', async t => {
  const { marketHTML } = await resources();
  const h = createMarketHarness({
    files: new Map([['/ext/cn.marginnote.mn-plugin-market/web-dist/market.html', Buffer.from(marketHTML)]]),
    networkHandler(url) {
      if (url === 'https://api.github.com/repos/642827083/MN-Pet') {
        return { status: 200, body: { full_name: '642827083/MN-Pet', name: 'MN-Pet', owner: { login: '642827083' }, default_branch: 'main', stargazers_count: 18 } };
      }
      if (url.startsWith('https://api.github.com/repos/642827083/MN-Pet/releases')) {
        return { status: 200, body: [{ id: 1, tag_name: 'v1.0.4', name: 'v1.0.4', body: '更新桌宠', prerelease: false, assets: [{ name: 'MN Pet-v1.0.4.mnaddon', size: 500, browser_download_url: 'https://github.com/642827083/MN-Pet/releases/download/v1.0.4/pet.mnaddon' }] }] };
      }
      if (url.endsWith('/README.zh.md') || url.endsWith('/README.md')) {
        return { status: 200, body: '# MN Pet\n\n<script>alert(1)</script>\n\n[主页](https://github.com/642827083/MN-Pet)\n\n![图](./demo.png)' };
      }
      return { status: 404, body: {} };
    }
  });
  h.seedAddon('cn.marginnote.mn-pet', { addonid: 'cn.marginnote.mn-pet', title: 'MN Pet', author: '乔木Joe', version: '1.0.3' });

  const { controller, doc } = await mountPanel(t, h);
  assert.equal(doc.defaultView.__MNPM_READY__, true);
  assert.match(doc.getElementById('installed-list').textContent, /MN Pet/);

  // 切换到 GitHub 追踪页并添加仓库。
  doc.getElementById('tab-repos').click();
  doc.getElementById('add-repo-input').value = '642827083/MN-Pet';
  doc.getElementById('add-repo-form').dispatchEvent(new doc.defaultView.Event('submit', { cancelable: true }));
  await flush();
  await flush();
  await flush();

  assert.match(doc.getElementById('repos-list').textContent, /1\.0\.4/);

  // 打开详情弹窗并测试 README 的 XSS 清洗与相对图片路径补全。
  doc.querySelector('#repos-list [data-action="detail"]').click();
  doc.querySelector('[data-modal-tab="readme"]').click();
  await flush();
  await flush();
  await flush();

  const modalBody = doc.getElementById('modal-body');
  assert.equal(modalBody.querySelector('script'), null);
  const img = modalBody.querySelector('img');
  assert.ok(img);
  assert.equal(img.getAttribute('src'), 'https://raw.githubusercontent.com/642827083/MN-Pet/main/demo.png');

  // 验证窗口拖拽持久化。
  const beforeX = controller.view.frame.x;
  const prev = h.context.self;
  h.context.self = controller;
  try {
    controller._methods.movePanel({ state: 3, translationInView: () => ({ x: 25, y: 15 }), setTranslationInView() {} });
  } finally {
    h.context.self = prev;
  }
  assert.equal(controller.view.frame.x, beforeX + 25);
  assert.equal(h.values.has('cn.marginnote.mn-plugin-market.windowFrame'), true);
});

test('长版本历史默认仅展开最新版并支持单独与全部折叠，全部更新具备容错汇总能力', async t => {
  const { marketHTML } = await resources();
  const okZip = buildAddonBuffer({ addonid: 'cn.marginnote.alpha', title: 'Alpha Addon', version: '1.1.0' });
  const h = createMarketHarness({
    files: new Map([['/ext/cn.marginnote.mn-plugin-market/web-dist/market.html', Buffer.from(marketHTML)]]),
    networkHandler(url) {
      if (url === 'https://api.github.com/repos/dev/alpha') {
        return { status: 200, body: { full_name: 'dev/alpha', name: 'alpha', owner: { login: 'dev' }, default_branch: 'main' } };
      }
      if (url.startsWith('https://api.github.com/repos/dev/alpha/releases')) {
        return {
          status: 200,
          body: [
            { id: 103, tag_name: 'v1.1.0', name: 'v1.1.0', body: '最新修复说明', published_at: '2026-11-20T00:00:00Z', prerelease: false, assets: [{ name: 'alpha.mnaddon', size: okZip.length, browser_download_url: 'https://github.com/dev/alpha/releases/download/v1.1.0/alpha.mnaddon' }] },
            { id: 102, tag_name: 'v1.0.5', name: 'v1.0.5', body: '历史说明 105', published_at: '2026-11-10T00:00:00Z', prerelease: false, assets: [{ name: 'alpha.mnaddon', size: 100, browser_download_url: 'https://github.com/dev/alpha/releases/download/v1.0.5/alpha.mnaddon' }] },
            { id: 101, tag_name: 'v1.0.0', name: 'v1.0.0', body: '初始版本说明', published_at: '2026-11-01T00:00:00Z', prerelease: false, assets: [{ name: 'alpha.mnaddon', size: 100, browser_download_url: 'https://github.com/dev/alpha/releases/download/v1.0.0/alpha.mnaddon' }] }
          ]
        };
      }
      if (url === 'https://api.github.com/repos/dev/beta') {
        return { status: 200, body: { full_name: 'dev/beta', name: 'beta', owner: { login: 'dev' }, default_branch: 'main' } };
      }
      if (url.startsWith('https://api.github.com/repos/dev/beta/releases')) {
        return {
          status: 200,
          body: [
            { id: 201, tag_name: 'v2.0.0', name: 'v2.0.0', body: '损坏包测试', prerelease: false, assets: [{ name: 'beta.mnaddon', size: 100, browser_download_url: 'https://github.com/dev/beta/releases/download/v2.0.0/beta.mnaddon' }] }
          ]
        };
      }
      if (url === 'https://github.com/dev/alpha/releases/download/v1.1.0/alpha.mnaddon') {
        return { status: 200, body: okZip };
      }
      return { status: 404, body: 'Not Found' };
    }
  });

  h.seedAddon('cn.marginnote.alpha', { addonid: 'cn.marginnote.alpha', title: 'Alpha Addon', version: '1.0.0', repository: 'dev/alpha' });
  h.seedAddon('cn.marginnote.beta', { addonid: 'cn.marginnote.beta', title: 'Beta Addon', version: '1.0.0', repository: 'dev/beta' });

  const { doc } = await mountPanel(t, h);
  doc.getElementById('btn-check-updates').click();
  await flush();
  await flush();
  await flush();
  await flush();

  // 打开 Alpha 详情页，校验长版本历史默认仅展开最新版，且可单个展开和全部展开/折叠。
  const alphaDetailBtn = Array.from(doc.querySelectorAll('#installed-list [data-action="detail"]')).find(el => el.dataset.id === 'cn.marginnote.alpha');
  alphaDetailBtn.click();
  await flush();

  const notesEls = Array.from(doc.querySelectorAll('[data-release-notes]'));
  assert.equal(notesEls.length, 3);
  assert.equal(notesEls[0].hidden, false);
  assert.equal(notesEls[1].hidden, true);
  assert.equal(notesEls[2].hidden, true);

  doc.querySelector('[data-toggle-release="102"]').click();
  assert.equal(notesEls[1].hidden, false);

  const toggleAllBtn = doc.querySelector('[data-toggle-all-releases]');
  assert.equal(toggleAllBtn.textContent, '全部展开');
  toggleAllBtn.click();
  assert.equal(notesEls.every(el => !el.hidden), true);
  assert.equal(toggleAllBtn.textContent, '全部折叠');
  toggleAllBtn.click();
  assert.equal(notesEls.every(el => el.hidden), true);

  doc.getElementById('modal-close').click();

  // 触发“全部更新”：Alpha 成功、Beta 404 失败，互不阻断且给出汇总提示。
  doc.getElementById('btn-update-all').click();
  for (let i = 0; i < 8; i++) await flush();

  const alphaManifest = JSON.parse(h.files.get('/ext/cn.marginnote.alpha/mnaddon.json').toString('utf8'));
  const betaManifest = JSON.parse(h.files.get('/ext/cn.marginnote.beta/mnaddon.json').toString('utf8'));
  assert.equal(alphaManifest.version, '1.1.0');
  assert.equal(betaManifest.version, '1.0.0');
  assert.match(doc.getElementById('mnpm-banner').textContent, /成功 1 个，失败 1 个：Beta Addon/);
});

test('已安装页跨作者批量绑定、保留人工绑定并从固定操作栏保存预览文件', async t => {
  const { marketHTML } = await resources();
  const h = createMarketHarness({
    files: new Map([['/ext/cn.marginnote.mn-plugin-market/web-dist/market.html', Buffer.from(marketHTML)]])
  });
  const { MNPMStorage } = h.context;
  const source = 'https://example.com/plugins.json';
  for (const [id, repo] of [['first', 'alice/first'], ['second', ''], ['manual', 'bob/manual']]) {
    h.seedAddon(id, { addonid: id, title: id, version: '1.0', repository: repo });
  }
  MNPMStorage.updateState(state => {
    state.sources.push({ url: source, enabled: true, name: '目录' });
    state.bindings.manual = 'other/manual';
    return state;
  });
  const cache = MNPMStorage.loadCache();
  cache.sources[source] = { entries: [
    { addonid: 'second', repo: 'bob/second', name: 'second', tags: [] },
    { addonid: 'second', repo: 'fork/second', name: 'fork', tags: [] }
  ] };
  MNPMStorage.saveCache(cache);
  const app = h.context.Application.sharedInstance();
  let exportedFile;
  app.saveFileWithUti = (path, uti) => { exportedFile = { path, uti }; };
  h.context.Application.sharedInstance = () => app;
  const { doc } = await mountPanel(t, h);
  assert.equal(doc.getElementById('btn-open-user-scan'), null);
  assert.equal(doc.getElementById('btn-scan-owner-642827083'), null);
  doc.getElementById('btn-batch-bind').click();
  await flush();
  assert.equal(h.context.MNPMUpdater.getMarketSnapshot('/ext/cn.marginnote.mn-plugin-market').localItems.find(it => it.addonid === 'second').repo, '');
  const rows = doc.querySelectorAll('[data-binding-row]');
  assert.equal(rows.length, 2);
  const conflict = doc.querySelector('[data-binding-row="second"] select');
  assert.equal(conflict.value, '');
  assert.equal(doc.getElementById('btn-apply-bindings').textContent, '绑定所选 1 项');
  conflict.value = 'bob/second';
  conflict.dispatchEvent(new doc.defaultView.Event('change', { bubbles: true }));
  doc.getElementById('btn-apply-bindings').click();
  await flush();
  const state = MNPMStorage.loadState();
  assert.deepEqual({ ...state.bindings }, { manual: 'other/manual', first: 'alice/first', second: 'bob/second' });
  assert.equal(state.repos.length, 2);
  doc.getElementById('btn-batch-bind').click();
  await flush();
  assert.equal(doc.getElementById('btn-apply-bindings').disabled, true);
  doc.getElementById('modal-close').click();
  doc.getElementById('tab-catalog').click();
  doc.getElementById('btn-export-catalog-source').click();
  await flush();
  const preview = doc.getElementById('catalog-export-textarea').value;
  assert.ok(JSON.parse(preview).plugins.some(plugin => plugin.repo === 'bob/second'));
  assert.ok(doc.querySelector('#modal-footer #btn-save-catalog'));
  doc.getElementById('btn-save-catalog').click();
  await flush();
  assert.equal(exportedFile.uti, 'public.json');
  assert.match(exportedFile.path, /\/plugins\.json$/);
  assert.equal(h.files.get(exportedFile.path).toString('utf8'), preview);
  delete app.saveFileWithUti;
  doc.getElementById('btn-save-catalog').click();
  await flush();
  assert.match(doc.getElementById('modal-feedback').textContent, /可使用“复制 JSON”/);
});

test('从文件导入、更新同一目录，只绑定所选目录并保留离线内容', async t => {
  const { marketHTML } = await resources();
  const h = createMarketHarness({ files: new Map([
    ['/ext/cn.marginnote.mn-plugin-market/web-dist/market.html', Buffer.from(marketHTML)]
  ]) });
  h.seedAddon('first', { addonid: 'first', title: 'First', version: '1.0' });
  h.seedAddon('other', { addonid: 'other', title: 'Other', version: '1.0', repository: 'bob/other' });
  const { doc } = await mountPanel(t, h);
  const button = doc.getElementById('btn-import-catalog');
  const input = doc.getElementById('catalog-file-input');
  let pickerOpened = false;
  input.addEventListener('click', () => { pickerOpened = true; });
  doc.getElementById('tab-catalog').click();
  button.click();
  assert.ok(pickerOpened);
  async function chooseFile(data, filename = 'plugins.json') {
    Object.defineProperty(input, 'files', { configurable: true, value: [{ name: filename, text: async () => JSON.stringify(data) }] });
    input.dispatchEvent(new doc.defaultView.Event('change', { bubbles: true }));
    for (let i = 0; i < 3; i++) await flush();
  }
  const source = { name: '学习工具', author: '甲', plugins: [
    { id: 'first', repo: 'alice/first', name: '首个插件' },
    { id: 'old', repo: 'alice/old', name: '旧项目' }
  ] };
  await chooseFile(source);
  assert.match(doc.getElementById('source-list').textContent, /学习工具 · 本地文件/);
  assert.match(doc.getElementById('catalog-list').textContent, /旧项目/);
  await chooseFile({ ...source, plugins: [{ ...source.plugins[0], summary: '新版'.repeat(9000) }] }, '转发的副本.json');
  assert.match(doc.getElementById('mnpm-banner').textContent, /已更新本地目录，共 1 个/);
  assert.equal(doc.querySelectorAll('.mnpm-source-pill').length, 1);
  assert.doesNotMatch(doc.getElementById('catalog-list').textContent, /旧项目/);
  await chooseFile({ ...source, plugins: [{ repo: '无效地址' }] });
  assert.match(doc.getElementById('mnpm-banner').textContent, /缺少有效的 GitHub 仓库/);
  assert.match(doc.getElementById('catalog-list').textContent, /首个插件/);

  doc.querySelector('[data-action="bind-source"]').click();
  await flush();
  assert.deepEqual(Array.from(doc.querySelectorAll('[data-binding-row]'), el => el.dataset.bindingRow), ['first']);
  doc.getElementById('btn-apply-bindings').click();
  await flush();
  assert.deepEqual({ ...h.context.MNPMStorage.loadState().bindings }, { first: 'alice/first' });

  const restored = createMarketHarness({ files: new Map(h.files) });
  const commands = restored.context.MNPMWebCommands.handlers;
  const controller = { addon: { marketMainPath: '/ext/cn.marginnote.mn-plugin-market' } };
  const snapshot = await commands.getMarketState(controller);
  assert.equal(snapshot.catalogItems[0].title, '首个插件');
  const key = snapshot.sources[0].url;
  assert.equal((await commands.toggleSource(controller, { url: key, enabled: false })).catalogItems.length, 0);
  assert.equal((await commands.toggleSource(controller, { url: key, enabled: true })).catalogItems.length, 1);
  const backup = restored.context.MNPMStorage.exportBackup();
  await commands.removeSource(controller, { url: key });
  assert.equal((await commands.getMarketState(controller)).sources.length, 0);
  assert.equal((await commands.importBackup(controller, { json: JSON.stringify(backup) })).snapshot.catalogItems[0].repo, 'alice/first');
});


test('推荐目录可一键订阅和绑定，目录操作及全部更新按安装与兼容状态一致', async t => {
  const { marketHTML } = await resources();
  const url = 'https://raw.githubusercontent.com/642827083/MN-Plugin-Market/main/catalog/plugins.json';
  const ids = ['current', 'ready', 'requires5', 'fresh'];
  const plugins = ids.map(id => ({
    id, repo: 'org/' + id, name: id, version: '2.0.0', tags: ['刷题'],
    marginnote_version_min: id === 'requires5' ? '5.0.0' : '4.0.0',
    summary: '[object NSNull]'
  }));
  const h = createMarketHarness({
    appVersion: '4.5.0',
    files: new Map([['/ext/cn.marginnote.mn-plugin-market/web-dist/market.html', Buffer.from(marketHTML)]]),
    networkHandler(address) {
      if (address === url) return { status: 200, body: { plugins } };
      for (const { id, repo } of plugins) {
        const api = 'https://api.github.com/repos/' + repo;
        if (address === api) return { status: 200, body: { full_name: repo, name: id, default_branch: 'main' } };
        if (address.startsWith(api + '/releases?')) return { status: 200, body: [{
          tag_name: 'v2.0.0', assets: [{ name: id + '.mnaddon', browser_download_url: 'https://github.com/' + repo + '/releases/download/v2.0.0/' + id + '.mnaddon' }]
        }] };
        if (address.endsWith('/' + id + '.mnaddon')) return { status: 200, body: buildAddonBuffer({ addonid: id, title: id, version: '2.0.0' }) };
      }
      return { status: 404, body: {} };
    }
  });
  for (const id of ids.slice(0, 3)) h.seedAddon(id, { addonid: id, title: id, version: id === 'current' ? '2.0.0' : '1.0.0' });
  const { doc } = await mountPanel(t, h);
  const click = async el => { el.click(); for (let i = 0; i < 6; i++) await flush(); };
  await click(doc.getElementById('tab-catalog'));
  const subscribe = doc.getElementById('btn-subscribe-community');
  assert.equal(subscribe.hidden, false);
  await click(subscribe);
  assert.equal(subscribe.hidden, true);
  assert.equal(h.context.MNPMStorage.loadState().sources.length, 1);
  await click(doc.querySelector('[data-action="bind-source"]'));
  assert.equal(doc.querySelectorAll('[data-binding-row]').length, 3);
  await click(doc.getElementById('btn-apply-bindings'));
  const card = id => doc.querySelector('#catalog-list [data-action="detail"][data-id="org/' + id + '"]').closest('article');
  assert.match(card('fresh').textContent, /查看可用版本/);
  await click(card('fresh').querySelector('[data-action="inspect-catalog"]'));
  assert.equal(doc.getElementById('mnpm-modal').hidden, false);
  assert.ok(!h.context.MNPMStorage.loadState().repos.some(r => r.fullName === 'org/fresh'));
  await click(doc.getElementById('modal-close'));
  await click(doc.getElementById('btn-check-updates'));
  assert.equal(card('fresh').querySelector('[data-action="install"]').textContent, '安装');
  assert.match(card('current').textContent, /已安装/);
  assert.equal(card('current').querySelector('[data-action="install"]'), null);
  assert.equal(card('ready').querySelector('[data-action="install"]').textContent, '更新到 v2.0.0');
  assert.match(card('requires5').textContent, /需 MN >= 5\.0\.0/);
  assert.equal(card('requires5').querySelector('[data-action="install"]'), null);
  assert.ok(!doc.getElementById('catalog-list').textContent.includes('[object NSNull]'));
  assert.equal(doc.getElementById('badge-installed-updates').textContent, '1');
  await click(doc.getElementById('btn-update-all'));
  assert.equal(JSON.parse(h.files.get('/ext/ready/mnaddon.json')).version, '2.0.0');
  assert.equal(JSON.parse(h.files.get('/ext/requires5/mnaddon.json')).version, '1.0.0');
  assert.ok(!h.requests.some(r => r.url.endsWith('/requires5.mnaddon')));
  assert.match(card('ready').textContent, /待重启/);
});

