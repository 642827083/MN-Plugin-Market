import test from 'node:test';
import assert from 'node:assert/strict';
import { createMarketHarness, buildAddonBuffer } from './support.mjs';

test('版本号比较支持 SemVer、v 前缀与 alpha 预发布标签', () => {
  const { context } = createMarketHarness();
  const V = context.MNPMVersion;

  assert.equal(V.compareVersions('v1.2.0', '1.2.0'), 0);
  assert.equal(V.compareVersions('1.2.0', '1.1.9'), 1);
  assert.equal(V.compareVersions('1.0.0', '1.0.0-beta.1'), 1);
  assert.equal(V.compareVersions('1.0.0-beta.2', '1.0.0-beta.1'), 1);
  assert.equal(V.compareVersions('0.0.7.alpha0925', '0.0.7.alpha0919'), 1);
  assert.equal(V.compareVersions('0.0.7', '0.0.7.alpha0925'), 1);
});

test('GitHub 仓库解析与 Release 附件默认优先正式包', () => {
  const { context } = createMarketHarness();
  const V = context.MNPMVersion;

  assert.deepEqual(JSON.parse(JSON.stringify(V.parseGitHubRepo('https://github.com/642827083/Focus-Next/releases'))), {
    owner: '642827083',
    repo: 'Focus-Next',
    fullName: '642827083/Focus-Next'
  });
  assert.deepEqual(JSON.parse(JSON.stringify(V.parseGitHubRepo('owner/repo.git'))), {
    owner: 'owner',
    repo: 'repo',
    fullName: 'owner/repo'
  });
  assert.equal(V.parseGitHubRepo('not a repo'), null);

  const assets = [
    { name: 'Focus Switch Test.mnaddon', downloadUrl: 'https://example.com/test.mnaddon' },
    { name: 'Focus Switch-v1.1.5.mnaddon', downloadUrl: 'https://example.com/prod.mnaddon' }
  ];
  assert.equal(V.selectReleaseAsset(assets, 'auto').name, 'Focus Switch-v1.1.5.mnaddon');
  assert.equal(V.selectReleaseAsset(assets, 'test').name, 'Focus Switch Test.mnaddon');
});

test('versions.json 兼容回退机制在当前 MN 版本较低时自动挑选历史兼容 Release', () => {
  const { context } = createMarketHarness({ appVersion: '4.4.5' });
  const V = context.MNPMVersion;

  const releases = [
    { tagName: 'v2.0.0', version: '2.0.0', prerelease: false, assets: [{ name: 'p2.mnaddon', downloadUrl: 'https://example.com/2.mnaddon' }] },
    { tagName: 'v1.4.0', version: '1.4.0', prerelease: false, assets: [{ name: 'p14.mnaddon', downloadUrl: 'https://example.com/14.mnaddon' }] }
  ];
  const versionsMap = { '2.0.0': '5.0.0', '1.4.0': '4.4.0' };
  const resolved = V.resolveTargetRelease(releases, { appVersion: '4.4.5', versionsMap });
  assert.equal(resolved.release.version, '1.4.0');
  assert.equal(resolved.fallbackUsed, true);
  assert.equal(resolved.compatibility.compatible, true);
});

test('代理校验禁止内网地址，且带 Token 的请求绝不流向公共代理', () => {
  const { context } = createMarketHarness();
  const N = context.MNPMNetwork;

  assert.equal(N.validateProxyPrefix('http://ghfast.top/').ok, false);
  assert.equal(N.validateProxyPrefix('https://127.0.0.1:8080/').ok, false);
  assert.equal(N.validateProxyPrefix('https://192.168.1.5/').ok, false);
  assert.equal(N.validateProxyPrefix('https://ghfast.top').value, 'https://ghfast.top/');

  const apiRoutes = N.buildCandidateRoutes('https://api.github.com/repos/a/b', {
    githubToken: 'ghp_secret123456789',
    proxyMode: 'custom',
    customProxyPrefix: 'https://ghfast.top/'
  });
  assert.equal(apiRoutes.length, 1);
  assert.equal(apiRoutes[0].id, 'direct');

  const dlRoutes = N.buildCandidateRoutes('https://github.com/a/b/releases/download/v1/x.mnaddon', {
    githubToken: 'ghp_secret123456789',
    proxyMode: 'auto'
  });
  assert.equal(dlRoutes.length, 1);
  assert.equal(dlRoutes[0].id, 'direct');
});

test('下载校验拒绝代理伪装 HTTP 200 的 HTML 页面，识别有效 ZIP 包', async () => {
  const validZip = buildAddonBuffer({ addonid: 'cn.marginnote.demo', version: '1.0.0', title: 'Demo' });
  const { context } = createMarketHarness({
    networkHandler(url) {
      if (url.startsWith('https://github.com/')) {
        return { status: 200, headers: { 'content-type': 'text/html' }, body: '<!DOCTYPE html><html>proxy error</html>' };
      }
      return { status: 200, headers: { 'content-type': 'application/octet-stream' }, body: validZip };
    }
  });

  const dl = await context.MNPMNetwork.downloadAddonData('https://github.com/a/b/releases/download/v1/demo.mnaddon', {
    settings: { proxyMode: 'auto', lastWorkingRoute: 'direct' }
  });
  assert.equal(dl.routeId.startsWith('mirror-'), true);
  assert.equal(dl.size, validZip.length);
});
