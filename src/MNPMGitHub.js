// GitHub 仓库 Release/Manifest 抓取与远程目录索引源解析。
var MNPMGitHub = (function () {
  var CACHE_TTL_MS = 10 * 60 * 1000;

  function normalizeReleases(rawList) {
    if (!Array.isArray(rawList)) return [];
    return rawList.filter(function (rel) {
      return rel && !rel.draft;
    }).map(function (rel) {
      var rawAssets = Array.isArray(rel.assets) ? rel.assets : [];
      var assets = rawAssets.filter(function (a) {
        return a && typeof a.name === 'string' && /\.mnaddon$/i.test(a.name) && a.browser_download_url;
      }).map(function (a) {
        return {
          name: String(a.name),
          size: Number(a.size) || 0,
          downloadUrl: String(a.browser_download_url),
          apiUrl: a.url ? String(a.url) : '',
          downloadCount: Number(a.download_count) || 0
        };
      }).sort(function (a, b) {
        var ta = MNPMVersion.isTestAssetName(a.name) ? 1 : 0;
        var tb = MNPMVersion.isTestAssetName(b.name) ? 1 : 0;
        return ta - tb;
      });
      var tag = String(rel.tag_name || '');
      return {
        id: rel.id || tag,
        tagName: tag,
        version: MNPMVersion.normalizeTag(tag || rel.name),
        name: String(rel.name || tag),
        body: String(rel.body || ''),
        publishedAt: String(rel.published_at || rel.created_at || ''),
        prerelease: Boolean(rel.prerelease),
        htmlUrl: String(rel.html_url || ''),
        assets: assets
      };
    });
  }

  async function tryFetchRawJSON(fullName, branch, paths, settings) {
    for (var i = 0; i < paths.length; i++) {
      var url = 'https://raw.githubusercontent.com/' + fullName + '/' + encodeURIComponent(branch || 'main') + '/' + paths[i];
      try {
        var res = await MNPMNetwork.requestJSON(url, { settings: settings, allowAuth: false, timeoutSeconds: 12 });
        if (res && res.data) return res.data;
      } catch (_) {}
    }
    return null;
  }

  async function inspectRepo(repoInput, options) {
    var parsed = MNPMVersion.parseGitHubRepo(repoInput);
    if (!parsed) throw new Error('无效的 GitHub 仓库地址：' + repoInput);
    var opts = options || {};
    var force = Boolean(opts.force);
    var state = opts.state || MNPMStorage.loadState();
    var settings = state.settings || {};
    var cache = opts.cache || MNPMStorage.loadCache();
    var key = parsed.fullName.toLowerCase();
    var cached = cache.repos[key] || null;

    if (!force && cached && cached.checkedAt && (Date.now() - cached.checkedAt < CACHE_TTL_MS)) {
      return cached;
    }

    var rateLimit = cached ? cached.rateLimit : null;
    var repoUrl = 'https://api.github.com/repos/' + parsed.fullName;
    var relUrl = 'https://api.github.com/repos/' + parsed.fullName + '/releases?per_page=15';

    var repoMeta = cached && cached.meta ? cached.meta : {
      fullName: parsed.fullName,
      name: parsed.repo,
      owner: parsed.owner,
      description: '',
      stars: 0,
      defaultBranch: 'main',
      htmlUrl: 'https://github.com/' + parsed.fullName,
      updatedAt: ''
    };
    var etagRepo = cached ? cached.etagRepo : '';
    var etagReleases = cached ? cached.etagReleases : '';
    var releases = cached && Array.isArray(cached.releases) ? cached.releases : [];

    var repoRes = await MNPMNetwork.requestJSON(repoUrl, {
      settings: settings,
      etag: force ? '' : etagRepo
    });
    if (repoRes.rateLimit) rateLimit = repoRes.rateLimit;
    if (!repoRes.notModified && repoRes.data) {
      var d = repoRes.data;
      repoMeta = {
        fullName: String(d.full_name || parsed.fullName),
        name: String(d.name || parsed.repo),
        owner: d.owner && d.owner.login ? String(d.owner.login) : parsed.owner,
        description: cleanText(d.description),
        stars: Number(d.stargazers_count) || 0,
        defaultBranch: String(d.default_branch || 'main'),
        htmlUrl: String(d.html_url || ('https://github.com/' + parsed.fullName)),
        updatedAt: String(d.pushed_at || d.updated_at || '')
      };
      etagRepo = repoRes.etag || '';
    }

    var relRes = await MNPMNetwork.requestJSON(relUrl, {
      settings: settings,
      etag: force ? '' : etagReleases
    });
    if (relRes.rateLimit) rateLimit = relRes.rateLimit;
    if (!relRes.notModified && Array.isArray(relRes.data)) {
      releases = normalizeReleases(relRes.data);
      etagReleases = relRes.etag || '';
    }

    // 读取仓库根目录或 src/ 下的 mnaddon.json，以及可选的 versions.json 兼容表。
    var branchManifest = cached ? cached.branchManifest : null;
    var versionsMap = cached ? cached.versionsMap : null;
    if (!repoRes.notModified || !branchManifest || force) {
      var manifestData = await tryFetchRawJSON(repoMeta.fullName, repoMeta.defaultBranch, ['mnaddon.json', 'src/mnaddon.json'], settings);
      if (manifestData && typeof manifestData === 'object') {
        branchManifest = {
          addonid: String(manifestData.addonid || ''),
          title: String(manifestData.title || ''),
          version: MNPMVersion.normalizeTag(manifestData.version || ''),
          author: String(manifestData.author || ''),
          marginnote_version_min: String(manifestData.marginnote_version_min || '')
        };
      }
      var versionsData = await tryFetchRawJSON(repoMeta.fullName, repoMeta.defaultBranch, ['versions.json'], settings);
      if (versionsData && typeof versionsData === 'object' && !Array.isArray(versionsData)) {
        versionsMap = versionsData;
      }
    }

    var snapshot = {
      fullName: repoMeta.fullName,
      meta: repoMeta,
      releases: releases,
      branchManifest: branchManifest,
      versionsMap: versionsMap,
      etagRepo: etagRepo,
      etagReleases: etagReleases,
      rateLimit: rateLimit,
      checkedAt: Date.now(),
      error: ''
    };

    cache.repos[key] = snapshot;
    if (!opts.skipCacheSave) MNPMStorage.saveCache(cache);
    return snapshot;
  }

  async function fetchReadme(repoInput, options) {
    var parsed = MNPMVersion.parseGitHubRepo(repoInput);
    if (!parsed) throw new Error('无效的 GitHub 仓库');
    var opts = options || {};
    var state = opts.state || MNPMStorage.loadState();
    var cache = MNPMStorage.loadCache();
    var key = parsed.fullName.toLowerCase();
    var cached = cache.readmes[key];
    if (!opts.force && cached && cached.text && (Date.now() - cached.fetchedAt < 30 * 60 * 1000)) {
      return cached.text;
    }

    var branch = opts.branch || (cache.repos[key] && cache.repos[key].meta && cache.repos[key].meta.defaultBranch) || 'main';
    var candidates = ['README.zh.md', 'README.md', 'readme.md'];
    for (var i = 0; i < candidates.length; i++) {
      var url = 'https://raw.githubusercontent.com/' + parsed.fullName + '/' + encodeURIComponent(branch) + '/' + candidates[i];
      try {
        var res = await MNPMNetwork.requestText(url, { settings: state.settings });
        if (res && res.text) {
          cache.readmes[key] = { text: res.text, fetchedAt: Date.now(), file: candidates[i] };
          MNPMStorage.saveCache(cache);
          return res.text;
        }
      } catch (_) {}
    }
    throw new Error('该仓库未找到可读的 README 文档');
  }

  function normalizeIndexEntry(item) {
    if (!item || typeof item !== 'object') return null;
    var repoSource = item.repo || item.github || item.repository || item.homepage || item.url || '';
    var parsed = MNPMVersion.parseGitHubRepo(repoSource);
    if (!parsed) return null;
    var addonid = String(item.addonid || (item.id !== parsed.fullName && item.id) || '').trim();
    return {
      id: addonid || parsed.fullName,
      addonid: addonid,
      name: String(item.name || item.title || parsed.repo),
      author: String(item.author || parsed.owner),
      summary: String(item.summary || item.description || ''),
      repo: parsed.fullName,
      tags: Array.isArray(item.tags) ? item.tags.map(String) : [],
      stars: Number(item.stars) || 0,
      version: MNPMVersion.normalizeTag(item.version || ''),
      minAppVersion: String(item.marginnote_version_min || item.minAppVersion || ''),
      channel: item.channel === 'prerelease' ? 'prerelease' : 'stable'
    };
  }

  function parseCatalogFile(text, filename) {
    var raw;
    try { raw = JSON.parse(String(text || '').replace(/^\uFEFF/, '')); }
    catch (_) { throw new Error('无法读取 JSON，请选择有效的插件目录文件'); }
    var list = Array.isArray(raw) ? raw : raw && raw.plugins;
    if (!Array.isArray(list)) throw new Error('目录需要包含 plugins 数组，或直接使用插件数组');
    var entries = new Map();
    list.forEach(function (item, index) {
      var entry = normalizeIndexEntry(item);
      if (!entry) throw new Error('第 ' + (index + 1) + ' 个插件缺少有效的 GitHub 仓库');
      var key = entry.repo.toLowerCase();
      if (!entries.has(key)) entries.set(key, entry);
    });
    var title = String(raw.name || '').trim();
    var author = String(raw.author || '').trim();
    var name = title || filename || 'plugins.json';
    var identity = title ? ['catalog', title, author] : ['file', name];
    var key = 'local:' + JSON.stringify(identity);
    return { kind: 'file', id: key, url: key, name: name, enabled: true, entries: Array.from(entries.values()) };
  }

  async function fetchIndexSource(sourceUrl, options) {
    var cleanUrl = String(sourceUrl || '').trim();
    if (!/^https?:\/\//i.test(cleanUrl)) throw new Error('订阅源地址无效');
    var opts = options || {};
    var state = opts.state || MNPMStorage.loadState();
    var cache = opts.cache || MNPMStorage.loadCache();
    var cached = cache.sources[cleanUrl];
    if (!opts.force && cached && (Date.now() - cached.fetchedAt < CACHE_TTL_MS)) {
      return cached;
    }

    var res = await MNPMNetwork.requestJSON(cleanUrl, {
      settings: state.settings,
      allowAuth: false,
      etag: opts.force ? '' : (cached && cached.etag ? cached.etag : '')
    });

    if (res.notModified && cached) {
      cached.fetchedAt = Date.now();
      if (!opts.skipCacheSave) MNPMStorage.saveCache(cache);
      return cached;
    }

    var raw = res.data;
    var list = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.plugins) ? raw.plugins : []);
    var entries = [];
    for (var i = 0; i < list.length; i++) {
      var entry = normalizeIndexEntry(list[i]);
      if (entry) entries.push(entry);
    }

    var result = {
      url: cleanUrl,
      name: (raw && !Array.isArray(raw) && raw.name) ? String(raw.name) : '',
      etag: res.etag || '',
      fetchedAt: Date.now(),
      entries: entries
    };
    cache.sources[cleanUrl] = result;
    if (!opts.skipCacheSave) MNPMStorage.saveCache(cache);
    return result;
  }

  function cleanText(val) {
    return MNPMNative.isNil(val) ? '' : String(val);
  }

  function parseGitHubUser(input) {
    var raw = String(input || '').trim();
    if (!raw) return '';
    var urlMatch = /^https?:\/\/(?:www\.)?github\.com\/([A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?)(?:\/.*|\?.*)?$/i.exec(raw);
    if (urlMatch) return urlMatch[1];
    if (/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/.test(raw)) return raw;
    return '';
  }

  function looksLikeMNRepo(repoObj) {
    var hay = [
      cleanText(repoObj && repoObj.name),
      cleanText(repoObj && repoObj.description),
      Array.isArray(repoObj && repoObj.topics) ? repoObj.topics.join(' ') : ''
    ].join(' ').toLowerCase();
    return /(marginnote|mnaddon|\bmn[-_ ]|bridge|\bmn\s*pet\b)/i.test(hay);
  }

  async function runPool(items, limit, worker) {
    var idx = 0;
    async function next() {
      while (idx < items.length) {
        var cur = idx++;
        await worker(items[cur], cur);
      }
    }
    var workers = [];
    for (var i = 0; i < Math.min(limit, items.length); i++) workers.push(next());
    await Promise.all(workers);
  }

  async function scanUserRepos(userInput, options) {
    var username = parseGitHubUser(userInput);
    if (!username) throw new Error('请输入有效的 GitHub 用户名或主页链接');
    var opts = options || {};
    var state = opts.state || MNPMStorage.loadState();
    var settings = state.settings || {};
    var cache = opts.cache || MNPMStorage.loadCache();
    var includeForks = Boolean(opts.includeForks);

    var url = 'https://api.github.com/users/' + encodeURIComponent(username) + '/repos?per_page=100&type=owner&sort=updated';
    var res = await MNPMNetwork.requestJSON(url, { settings: settings, timeoutSeconds: 20 });
    var rawList = Array.isArray(res.data) ? res.data : [];
    var candidates = rawList.filter(function (r) {
      if (!r || r.archived) return false;
      if (!includeForks && r.fork) return false;
      return Boolean(r.full_name);
    });

    var found = [];
    await runPool(candidates, 4, async function (r) {
      var fullName = cleanText(r.full_name);
      var branch = cleanText(r.default_branch) || 'main';
      var manifest = await tryFetchRawJSON(fullName, branch, ['mnaddon.json', 'src/mnaddon.json'], settings);
      var hasManifest = Boolean(manifest && typeof manifest === 'object' && !MNPMNative.isNil(manifest.addonid));
      if (!hasManifest && !looksLikeMNRepo(r)) return;

      var normalized = [];
      var latestRelease = null;
      try {
        var relRes = await MNPMNetwork.requestJSON(
          'https://api.github.com/repos/' + fullName + '/releases?per_page=10',
          { settings: settings, timeoutSeconds: 15 }
        );
        normalized = normalizeReleases(Array.isArray(relRes.data) ? relRes.data : []);
        latestRelease = normalized.find(function (item) {
          return !item.prerelease && item.assets && item.assets.length > 0;
        }) || normalized[0] || null;
      } catch (_) {}

      var hasAsset = Boolean(latestRelease && latestRelease.assets && latestRelease.assets.length > 0);
      if (!hasManifest && !hasAsset) return;

      var addonid = hasManifest ? cleanText(manifest.addonid).trim() : '';
      var branchManifest = hasManifest ? {
        addonid: addonid,
        title: cleanText(manifest.title),
        version: MNPMVersion.normalizeTag(cleanText(manifest.version)),
        author: cleanText(manifest.author),
        marginnote_version_min: cleanText(manifest.marginnote_version_min)
      } : null;

      cache.repos[fullName.toLowerCase()] = {
        fullName: fullName,
        meta: {
          fullName: fullName,
          name: cleanText(r.name) || fullName.split('/').pop(),
          owner: (r.owner && cleanText(r.owner.login)) || username,
          description: cleanText(r.description),
          stars: Number(r.stargazers_count) || 0,
          defaultBranch: branch,
          htmlUrl: cleanText(r.html_url) || ('https://github.com/' + fullName),
          updatedAt: cleanText(r.pushed_at || r.updated_at)
        },
        releases: normalized,
        branchManifest: branchManifest,
        versionsMap: null,
        etagRepo: '',
        etagReleases: '',
        rateLimit: null,
        checkedAt: Date.now(),
        error: ''
      };

      found.push({
        repo: fullName,
        id: addonid || fullName,
        addonid: addonid,
        name: (hasManifest && cleanText(manifest.title)) || cleanText(r.name) || fullName,
        author: (hasManifest && cleanText(manifest.author)) || (r.owner && cleanText(r.owner.login)) || username,
        summary: cleanText(r.description),
        version: (latestRelease && latestRelease.version) || (hasManifest ? MNPMVersion.normalizeTag(cleanText(manifest.version)) : ''),
        minAppVersion: hasManifest ? cleanText(manifest.marginnote_version_min) : '',
        stars: Number(r.stargazers_count) || 0,
        hasReleaseAsset: hasAsset,
        latestTag: latestRelease ? latestRelease.tagName : '',
        defaultBranch: branch
      });
    });

    if (!opts.skipCacheSave && found.length > 0) MNPMStorage.saveCache(cache);

    found.sort(function (a, b) {
      if ((b.stars || 0) !== (a.stars || 0)) return (b.stars || 0) - (a.stars || 0);
      return a.name.localeCompare(b.name);
    });

    return {
      username: username,
      totalRepos: candidates.length,
      plugins: found
    };
  }

  return {
    inspectRepo: inspectRepo,
    fetchReadme: fetchReadme,
    fetchIndexSource: fetchIndexSource,
    normalizeIndexEntry: normalizeIndexEntry,
    parseCatalogFile: parseCatalogFile,
    parseGitHubUser: parseGitHubUser,
    scanUserRepos: scanUserRepos
  };
})();
