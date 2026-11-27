import test from 'node:test';
import assert from 'node:assert/strict';
import { createMarketHarness, buildAddonBuffer } from './support.mjs';

test('全盘扫描兼容任意 addonid，能自动捕捉 GitHub 新版、备份替换并在重启后清理待重启标记', async () => {
  const pkgV115 = buildAddonBuffer({
    addonid: 'cn.marginnote.focus-next',
    title: 'Focus Switch',
    author: '乔木Joe',
    version: '1.1.5',
    marginnote_version_min: '4.4.5'
  });

  const h = createMarketHarness({
    networkHandler(url) {
      if (url === 'https://api.github.com/repos/642827083/Focus-Next') {
        return {
          status: 200,
          headers: { etag: '"repo-1"' },
          body: { full_name: '642827083/Focus-Next', name: 'Focus-Next', owner: { login: '642827083' }, default_branch: 'main', stargazers_count: 42 }
        };
      }
      if (url.startsWith('https://api.github.com/repos/642827083/Focus-Next/releases')) {
        return {
          status: 200,
          headers: { etag: '"rel-1"' },
          body: [
            {
              id: 10,
              tag_name: 'v1.1.5',
              name: 'Focus Switch 1.1.5',
              body: '新增快捷键说明',
              prerelease: false,
              assets: [
                { name: 'Focus Switch Test.mnaddon', size: 1200, browser_download_url: 'https://github.com/642827083/Focus-Next/releases/download/v1.1.5/test.mnaddon' },
                { name: 'Focus Switch-v1.1.5.mnaddon', size: pkgV115.length, browser_download_url: 'https://github.com/642827083/Focus-Next/releases/download/v1.1.5/prod.mnaddon' }
              ]
            }
          ]
        };
      }
      if (url === 'https://github.com/642827083/Focus-Next/releases/download/v1.1.5/prod.mnaddon') {
        return { status: 200, body: pkgV115 };
      }
      return { status: 404, body: { message: 'Not Found' } };
    }
  });

  // 同时放置两种不同命名体系与非 addonid 目录名的插件。
  h.seedAddon('marginnote.extension.mnutils', { addonid: 'marginnote.extension.mnutils', title: 'MN Utils', version: '0.2.7' });
  h.seedAddon('FocusSwitchLegacyDir', { addonid: 'cn.marginnote.focus-next', title: 'Focus Switch', version: '1.1.4', marginnote_version_min: '4.4.5' });

  const initial = h.context.MNPMUpdater.getMarketSnapshot('/ext/cn.marginnote.mn-plugin-market');
  assert.equal(initial.localItems.length, 2);

  const ctrl = { addon: { marketMainPath: '/ext/cn.marginnote.mn-plugin-market', window: 'main-win' }, visible: true, panelToken: 't' };
  const added = await h.context.MNPMWebCommands.handlers.addRepo(ctrl, {
    repo: 'https://github.com/642827083/Focus-Next',
    bindAddonId: 'cn.marginnote.focus-next'
  });

  const focusItem = added.snapshot.localItems.find(x => x.addonid === 'cn.marginnote.focus-next');
  assert.equal(focusItem.hasUpdate, true);
  assert.equal(focusItem.latestVersion, '1.1.5');
  assert.equal(focusItem.targetAsset.name, 'Focus Switch-v1.1.5.mnaddon');

  const installed = await h.context.MNPMWebCommands.handlers.installAddon(ctrl, {
    url: focusItem.targetAsset.downloadUrl,
    expectedAddonId: 'cn.marginnote.focus-next',
    repo: '642827083/Focus-Next'
  });

  assert.equal(installed.install.version, '1.1.5');
  assert.equal(installed.install.restartRequired, true);
  assert.equal(h.files.has('/ext/FocusSwitchLegacyDir/mnaddon.json'), false);
  const newManifest = JSON.parse(h.files.get('/ext/cn.marginnote.focus-next/mnaddon.json').toString('utf8'));
  assert.equal(newManifest.version, '1.1.5');
  assert.equal(h.context.MNPMLocalAddons.listBackups('cn.marginnote.focus-next').length, 1);

  // 模拟重启 MN 后触发 addonDidConnect，清理待重启状态。
  h.addonClass.statics.addonDidConnect();
  const afterRestart = h.context.MNPMUpdater.getMarketSnapshot('/ext/cn.marginnote.mn-plugin-market');
  const afterItem = afterRestart.localItems.find(x => x.addonid === 'cn.marginnote.focus-next');
  assert.equal(afterItem.pendingRestart, null);
  assert.equal(afterItem.status, 'up_to_date');
});

test('addonid 不匹配阻断覆盖，移动失败自动回滚，支持停用恢复、卸载与备份合并导入且脱敏 Token', async () => {
  const wrongPkg = buildAddonBuffer({ addonid: 'cn.marginnote.other', title: 'Other', version: '2.0.0' });
  const rightPkg = buildAddonBuffer({ addonid: 'cn.marginnote.demo', title: 'Demo', version: '1.1.0' });

  const h = createMarketHarness({
    networkHandler(url) {
      if (url.endsWith('wrong.mnaddon')) return { status: 200, body: wrongPkg };
      return { status: 200, body: rightPkg };
    }
  });
  h.seedAddon('cn.marginnote.demo', { addonid: 'cn.marginnote.demo', title: 'Demo', version: '1.0.0' });
  h.seedAddon('cn.marginnote.mn-plugin-market', { addonid: 'cn.marginnote.mn-plugin-market', title: 'MN Plugin Market', version: '0.0.0' });

  const ctrl = { addon: { marketMainPath: '/ext/cn.marginnote.mn-plugin-market', window: 'main-win' } };

  await assert.rejects(() => h.context.MNPMWebCommands.handlers.installAddon(ctrl, {
    url: 'https://example.com/wrong.mnaddon',
    expectedAddonId: 'cn.marginnote.demo'
  }), /不一致/);

  // 模拟移动新目录失败，验证旧版本被自动回滚。
  h.setFailMoveDstPrefix('/ext/cn.marginnote.demo');
  await assert.rejects(() => h.context.MNPMWebCommands.handlers.installAddon(ctrl, {
    url: 'https://example.com/right.mnaddon',
    expectedAddonId: 'cn.marginnote.demo'
  }), /回滚/);
  h.setFailMoveDstPrefix('');
  const intact = JSON.parse(h.files.get('/ext/cn.marginnote.demo/mnaddon.json').toString('utf8'));
  assert.equal(intact.version, '1.0.0');

  // 停用 -> 恢复启用 -> 禁止停用市场自身。
  await assert.rejects(() => h.context.MNPMWebCommands.handlers.disableAddon(ctrl, { addonid: 'cn.marginnote.mn-plugin-market' }), /市场自身/);
  await h.context.MNPMWebCommands.handlers.disableAddon(ctrl, { addonid: 'cn.marginnote.demo' });
  assert.equal(h.files.has('/ext/cn.marginnote.demo/mnaddon.json'), false);
  await h.context.MNPMWebCommands.handlers.enableAddon(ctrl, { addonid: 'cn.marginnote.demo' });
  assert.equal(h.files.has('/ext/cn.marginnote.demo/mnaddon.json'), true);

  // Token 脱敏与备份导入合并测试。
  await h.context.MNPMWebCommands.handlers.saveSettings(ctrl, { tokenProvided: true, githubToken: 'ghp_superSecretTokenValue999' });
  const exported = await h.context.MNPMWebCommands.handlers.exportBackup(ctrl);
  assert.equal(exported.json.includes('ghp_superSecretTokenValue999'), false);

  h.context.MNPMStorage.log('INFO', 'test', 'Header Bearer ghp_superSecretTokenValue999 at /documents/test');
  const logs = await h.context.MNPMWebCommands.handlers.exportLogs(ctrl);
  assert.equal(logs.text.includes('ghp_superSecretTokenValue999'), false);
  assert.equal(logs.text.includes('<MN_DOCUMENTS>'), true);

  const merged = await h.context.MNPMWebCommands.handlers.importBackup(ctrl, {
    json: JSON.stringify({
      format: 'mn-plugin-market-backup/v1',
      repos: [{ fullName: 'foo/bar' }],
      notes: { 'cn.marginnote.demo': '我的测试备注' }
    })
  });
  assert.equal(merged.stats.addedRepos, 1);
  assert.equal(merged.stats.mergedNotes, 1);
  assert.equal(h.context.MNPMStorage.loadState().settings.githubToken, 'ghp_superSecretTokenValue999');
});

test('已安装列表按可更新、待重启、已安装、已停用优先级智能排序', async () => {
  const h = createMarketHarness({
    networkHandler(url) {
      if (url === 'https://api.github.com/repos/foo/z-plugin') {
        return { status: 200, body: { full_name: 'foo/z-plugin', name: 'z-plugin', owner: { login: 'foo' }, default_branch: 'main' } };
      }
      if (url.startsWith('https://api.github.com/repos/foo/z-plugin/releases')) {
        return {
          status: 200,
          body: [{
            id: 1,
            tag_name: 'v2.0.0',
            name: 'v2.0.0',
            prerelease: false,
            assets: [{ name: 'z.mnaddon', size: 100, browser_download_url: 'https://github.com/foo/z-plugin/releases/download/v2.0.0/z.mnaddon' }]
          }]
        };
      }
      return { status: 404, body: {} };
    }
  });

  h.seedAddon('cn.marginnote.a-normal', { addonid: 'cn.marginnote.a-normal', title: 'A Normal', version: '1.0.0' });
  h.seedAddon('cn.marginnote.b-disabled', { addonid: 'cn.marginnote.b-disabled', title: 'B Disabled', version: '1.0.0' });
  h.seedAddon('cn.marginnote.c-pending', { addonid: 'cn.marginnote.c-pending', title: 'C Pending', version: '1.0.0' });
  h.seedAddon('cn.marginnote.z-updatable', { addonid: 'cn.marginnote.z-updatable', title: 'Z Updatable', version: '1.0.0', repository: 'foo/z-plugin' });

  const ctrl = { addon: { marketMainPath: '/ext/cn.marginnote.mn-plugin-market', window: 'main-win' } };
  await h.context.MNPMWebCommands.handlers.disableAddon(ctrl, { addonid: 'cn.marginnote.b-disabled' });
  h.context.MNPMStorage.updateState(cur => {
    cur.pendingRestart['cn.marginnote.c-pending'] = { version: '1.0.0', title: 'C Pending', action: 'update', at: Date.now() };
    delete cur.pendingRestart['cn.marginnote.b-disabled'];
    return cur;
  });

  await h.context.MNPMWebCommands.handlers.checkUpdates(ctrl, { force: true });
  const snap = h.context.MNPMUpdater.getMarketSnapshot('/ext/cn.marginnote.mn-plugin-market');
  assert.deepEqual(Array.from(snap.localItems, x => x.title), ['Z Updatable', 'C Pending', 'A Normal', 'B Disabled']);
});

test('支持扫描 GitHub 账号下插件仓库、批量导入并导出标准社区 plugins.json 且不泄露私人备注', async () => {
  const h = createMarketHarness({
    networkHandler(url) {
      if (url.startsWith('https://api.github.com/users/642827083/repos')) {
        return {
          status: 200,
          body: [
            { full_name: '642827083/MN-Pet', name: 'MN-Pet', owner: { login: '642827083' }, default_branch: 'main', stargazers_count: 18, description: 'MarginNote 独立桌宠插件', fork: false, archived: false },
            { full_name: '642827083/Focus-Next', name: 'Focus-Next', owner: { login: '642827083' }, default_branch: 'main', stargazers_count: 25, description: '卡片切换插件', fork: false, archived: false },
            { full_name: '642827083/dotfiles', name: 'dotfiles', owner: { login: '642827083' }, default_branch: 'main', stargazers_count: 2, description: 'Personal configs', fork: false, archived: false },
            { full_name: '642827083/old-fork', name: 'MN-Old', owner: { login: '642827083' }, default_branch: 'main', stargazers_count: 1, fork: true, archived: false }
          ]
        };
      }
      if (url === 'https://raw.githubusercontent.com/642827083/MN-Pet/main/src/mnaddon.json') {
        return { status: 200, body: { addonid: 'cn.marginnote.mn-pet', title: 'MN Pet', author: '乔木Joe', version: '1.0.3', marginnote_version_min: '4.5.0' } };
      }
      if (url === 'https://raw.githubusercontent.com/642827083/Focus-Next/main/src/mnaddon.json') {
        return { status: 200, body: { addonid: 'cn.marginnote.focus-next', title: 'Focus Switch', author: '乔木Joe', version: '1.1.4', marginnote_version_min: '4.4.5' } };
      }
      if (url.startsWith('https://api.github.com/repos/642827083/MN-Pet/releases')) {
        return { status: 200, body: [{ id: 1, tag_name: 'v1.0.3', name: 'v1.0.3', prerelease: false, assets: [{ name: 'MN Pet-v1.0.3.mnaddon', size: 1200, browser_download_url: 'https://github.com/642827083/MN-Pet/releases/download/v1.0.3/pet.mnaddon' }] }] };
      }
      if (url.startsWith('https://api.github.com/repos/642827083/Focus-Next/releases')) {
        return { status: 200, body: [{ id: 2, tag_name: 'v1.1.4', name: 'v1.1.4', prerelease: false, assets: [{ name: 'Focus.Switch-v1.1.4.mnaddon', size: 800, browser_download_url: 'https://github.com/642827083/Focus-Next/releases/download/v1.1.4/focus.mnaddon' }] }] };
      }
      return { status: 404, body: {} };
    }
  });

  h.seedAddon('cn.marginnote.mn-pet', { addonid: 'cn.marginnote.mn-pet', title: 'MN Pet', author: '乔木Joe', version: '1.0.3' });
  const ctrl = { addon: { marketMainPath: '/ext/cn.marginnote.mn-plugin-market', window: 'main-win' } };
  await h.context.MNPMWebCommands.handlers.saveNote(ctrl, { key: 'cn.marginnote.mn-pet', note: '私人快捷键备忘' });

  const scanRes = await h.context.MNPMWebCommands.handlers.scanGitHubUser(ctrl, { username: 'https://github.com/642827083' });
  assert.equal(scanRes.username, '642827083');
  assert.equal(scanRes.totalRepos, 3);
  assert.equal(scanRes.plugins.length, 2);
  const mnPetScan = scanRes.plugins.find(p => p.repo === '642827083/MN-Pet');
  assert.equal(mnPetScan.alreadyInstalled, true);
  assert.equal(mnPetScan.hasReleaseAsset, true);

  const imported = await h.context.MNPMWebCommands.handlers.importScannedRepos(ctrl, {
    items: scanRes.plugins.map(p => ({ repo: p.repo, addonid: p.addonid }))
  });
  assert.equal(imported.added, 2);
  assert.equal(imported.snapshot.trackedRepos.length, 2);

  const exported = await h.context.MNPMWebCommands.handlers.exportCatalogJson(ctrl, {
    name: '642827083 插件源',
    author: '乔木Joe'
  });
  assert.equal(exported.count, 2);
  assert.equal(exported.json.includes('私人快捷键备忘'), false);
  const parsedCatalog = JSON.parse(exported.json);
  assert.equal(parsedCatalog.name, '642827083 插件源');
  assert.deepEqual(parsedCatalog.plugins.map(p => p.repo), ['642827083/Focus-Next', '642827083/MN-Pet']);
  assert.equal(parsedCatalog.plugins[0].id, 'cn.marginnote.focus-next');
  assert.equal(parsedCatalog.plugins[1].marginnote_version_min, '4.5.0');
});

test('导出的目录可直接导入，刷新时只请求在线目录', async () => {
  const url = 'https://example.com/plugins.json';
  const h = createMarketHarness({ networkHandler: () => ({ status: 200, body: [{ repo: 'alice/online' }] }) });
  const commands = h.context.MNPMWebCommands.handlers;
  const controller = { addon: { marketMainPath: '/ext/cn.marginnote.mn-plugin-market' } };
  const source = createMarketHarness();
  source.seedAddon('math', { addonid: 'math', title: '数学', version: '1', repository: 'alice/math' });
  const exported = await source.context.MNPMWebCommands.handlers.exportCatalogJson(controller, { name: '自用目录' });
  await commands.importCatalogFile(controller, { filename: 'plugins.json', json: exported.json });
  await commands.addSource(controller, { url });
  const fetched = [];
  const original = h.context.MNPMGitHub.fetchIndexSource;
  h.context.MNPMGitHub.fetchIndexSource = (address, opts) => {
    fetched.push(address);
    return original(address, opts);
  };
  const res = await commands.checkUpdates(controller, { force: true });
  assert.deepEqual(fetched, [url]);
  assert.deepEqual(Array.from(res.snapshot.catalogItems, it => it.repo).sort(), ['alice/math', 'alice/online']);
  assert.equal(res.snapshot.sources.length, 2);
});


test('1.0.0 迁移旧目录订阅和缓存，保留停用状态与自定义名称', () => {
  const h = createMarketHarness();
  const store = h.context.MNPMStorage;
  const oldUrl = 'https://raw.githubusercontent.com/642827083/MN-Plugin-Catalog/main/plugins.json';
  const newUrl = 'https://raw.githubusercontent.com/642827083/MN-Plugin-Market/main/catalog/plugins.json';
  store.updateState(state => {
    state.sources.push({ id: oldUrl, url: oldUrl, name: '乔木的插件目录', enabled: false });
    return state;
  });
  const [source] = store.loadState().sources;
  assert.equal(source.url, newUrl);
  assert.equal(source.id, newUrl);
  assert.equal(source.name, '乔木Joe的插件目录');
  assert.equal(source.enabled, false);

  store.importBackup({ format: 'mn-plugin-market-backup/v1', sources: [{ url: oldUrl, enabled: true }] });
  assert.equal(store.loadState().sources.length, 1);
  assert.equal(store.loadState().sources[0].enabled, false);
  const migrated = store.normalizeState({ sources: [{ url: oldUrl }, { url: newUrl, name: '我的目录' }] });
  assert.equal(migrated.sources.length, 1);
  assert.equal(migrated.sources[0].name, '我的目录');
  store.saveCache({ sources: { [oldUrl]: { url: oldUrl, entries: [{ repo: 'joe/test' }], etag: 'old', fetchedAt: 10 } } });
  const cache = store.loadCache().sources;
  assert.equal(cache[oldUrl], undefined);
  assert.equal(cache[newUrl].entries[0].repo, 'joe/test');
  assert.equal(cache[newUrl].etag, '');
});

