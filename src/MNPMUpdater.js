// 插件市场聚合视图、GitHub 批量更新检测与后台定时提醒调度。
var MNPMUpdater = (function () {
  var badgeCount = 0;
  var checkTimer = null;
  var sessionNoticeShown = false;

  function buildCatalogEntries(state, cache, sourceUrl) {
    var map = {};
    (state.sources || []).forEach(function (src) {
      if (!src.enabled || (sourceUrl && sourceUrl !== src.url)) return;
      var cached = src.kind === 'file' ? src : cache.sources[src.url];
      if (!cached || !Array.isArray(cached.entries)) return;
      cached.entries.forEach(function (entry) {
        var key = entry.repo.toLowerCase();
        if (!map[key]) {
          map[key] = Object.assign({}, entry, { sourceUrls: [src.url] });
        } else if (map[key].sourceUrls.indexOf(src.url) < 0) {
          map[key].sourceUrls.push(src.url);
          map[key].tags = Array.from(new Set((map[key].tags || []).concat(entry.tags || [])));
        }
      });
    });
    return map;
  }

  function matchingRepos(addon, state, catalogByRepo) {
    var matches = new Map();
    function add(repo) {
      if (repo) matches.set(repo.toLowerCase(), repo);
    }
    add(addon.declaredRepo);
    state.repos.forEach(function (cfg) {
      if (cfg.boundAddonId === addon.addonid) add(cfg.fullName);
    });
    Object.keys(catalogByRepo).forEach(function (key) {
      var entry = catalogByRepo[key];
      if (entry.addonid === addon.addonid) add(entry.repo);
    });
    return Array.from(matches.values());
  }

  function resolveRepoForLocal(addon, state, catalogByRepo) {
    if (state.bindings[addon.addonid]) return state.bindings[addon.addonid];
    var matches = matchingRepos(addon, state, catalogByRepo);
    return matches.length === 1 ? matches[0] : '';
  }

  function bindingCandidates(mainPath, state, sourceUrl) {
    var catalog = buildCatalogEntries(state, MNPMStorage.loadCache(), sourceUrl);
    var scan = MNPMLocalAddons.scanAll(mainPath);
    var rows = [];
    var reserved = new Map();
    Object.keys(state.bindings).forEach(function (id) {
      reserved.set(state.bindings[id].toLowerCase(), id);
    });
    state.repos.forEach(function (cfg) {
      if (cfg.boundAddonId && !reserved.has(cfg.fullName.toLowerCase())) {
        reserved.set(cfg.fullName.toLowerCase(), cfg.boundAddonId);
      }
    });
    scan.installed.forEach(function (addon) {
      var id = addon.addonid;
      if (state.bindings[id]) return;
      var matches = matchingRepos(addon, state, catalog).filter(function (repo) {
        var ownerId = reserved.get(repo.toLowerCase());
        if (ownerId && ownerId !== id) return false;
        if (!sourceUrl) return true;
        var entry = catalog[repo.toLowerCase()];
        return entry && (!entry.addonid || entry.addonid === id);
      });
      if (matches.length) rows.push({ addonid: id, title: addon.title, repos: matches });
    });
    return rows;
  }

  function evaluateRepoStatus(repoFullName, localAddon, repoConfig, snapshot, state, catalogEntry) {
    var key = repoFullName.toLowerCase();
    var includePre = repoConfig ? repoConfig.channel === 'prerelease' : Boolean(state.settings.includePrereleaseDefault);
    var assetPref = repoConfig ? repoConfig.assetPreference : 'auto';
    var appVer = MNPMNative.appVersion();
    // 分支和目录中的最低版本只适用于各自声明的插件版本，版本映射表优先。
    var requirements = {};
    if (catalogEntry && catalogEntry.version && catalogEntry.minAppVersion) {
      requirements[MNPMVersion.normalizeTag(catalogEntry.version)] = catalogEntry.minAppVersion;
    }
    var manifest = snapshot && snapshot.branchManifest;
    if (manifest && manifest.version && manifest.marginnote_version_min) {
      requirements[MNPMVersion.normalizeTag(manifest.version)] = manifest.marginnote_version_min;
    }
    var versionsMap = snapshot && snapshot.versionsMap || {};
    Object.keys(versionsMap).forEach(function (tag) {
      requirements[MNPMVersion.normalizeTag(tag)] = versionsMap[tag];
    });
    var targetInfo = snapshot ? MNPMVersion.resolveTargetRelease(snapshot.releases || [], {
      includePrerelease: includePre,
      versionsMap: requirements,
      appVersion: appVer,
      assetPreference: assetPref
    }) : { release: null, compatibility: { status: 'unknown', compatible: true }, fallbackUsed: false };

    var targetRelease = targetInfo.release;
    var targetAsset = targetRelease ? MNPMVersion.selectReleaseAsset(targetRelease.assets, assetPref) : null;
    var branchVer = snapshot && snapshot.branchManifest ? snapshot.branchManifest.version : '';
    var latestVer = targetRelease ? targetRelease.version : branchVer;
    var currentVer = localAddon ? localAddon.version : '';
    var pending = localAddon ? state.pendingRestart[localAddon.addonid] : null;
    var ignoredVer = localAddon ? state.ignoredVersions[localAddon.addonid] : state.ignoredVersions['repo:' + key];

    var status = 'not_installed';
    var hasUpdate = false;

    if (localAddon) {
      if (localAddon.status === 'disabled') status = 'disabled';
      else if (pending && pending.version && latestVer && MNPMVersion.compareVersions(pending.version, latestVer) >= 0) {
        status = 'pending_restart';
      } else if (targetRelease && targetAsset) {
        var cmp = MNPMVersion.compareVersions(targetRelease.version, currentVer);
        if (cmp > 0) {
          status = targetInfo.compatibility.compatible ? 'update_available' : 'incompatible';
          hasUpdate = status === 'update_available' && ignoredVer !== targetRelease.version;
        } else {
          status = 'up_to_date';
        }
      } else if (branchVer && MNPMVersion.compareVersions(branchVer, currentVer) > 0) {
        status = 'source_only';
      } else {
        status = 'up_to_date';
      }
    } else if (targetRelease && !targetInfo.compatibility.compatible) {
      status = 'incompatible';
    } else if (!targetRelease && branchVer) {
      status = 'source_only';
    }

    return {
      repo: snapshot ? snapshot.fullName : repoFullName,
      targetRelease: targetRelease,
      targetAsset: targetAsset,
      latestVersion: latestVer,
      branchManifest: snapshot ? snapshot.branchManifest : null,
      compatibility: targetInfo.compatibility,
      fallbackUsed: Boolean(targetInfo.fallbackUsed),
      status: status,
      hasUpdate: hasUpdate,
      ignored: Boolean(targetRelease && ignoredVer === targetRelease.version),
      snapshot: snapshot
    };
  }

  function localSortWeight(item) {
    if (item.hasUpdate && item.status === 'update_available') return 0;
    if (item.status === 'incompatible') return 1;
    if (item.status === 'source_only') return 2;
    if (item.status === 'pending_restart' || item.pendingRestart) return 3;
    if (item.localStatus === 'disabled' || item.status === 'disabled') return 5;
    return 4;
  }

  function sortLocalItems(list) {
    return list.sort(function (a, b) {
      var wa = localSortWeight(a);
      var wb = localSortWeight(b);
      if (wa !== wb) return wa - wb;
      return String(a.title || '').localeCompare(String(b.title || ''));
    });
  }

  function getMarketSnapshot(mainPath) {
    var state = MNPMStorage.loadState();
    var cache = MNPMStorage.loadCache();
    var scan = MNPMLocalAddons.scanAll(mainPath);
    var catalogByRepo = buildCatalogEntries(state, cache);

    var repoCfgByKey = {};
    state.repos.forEach(function (r) { repoCfgByKey[r.fullName.toLowerCase()] = r; });

    var allLocal = scan.installed.concat(scan.disabled);
    var localItems = [];
    var boundRepoKeys = {};
    var updatableCount = 0;

    allLocal.forEach(function (addon) {
      var repo = resolveRepoForLocal(addon, state, catalogByRepo);
      var repoKey = repo ? repo.toLowerCase() : '';
      if (repoKey) boundRepoKeys[repoKey] = addon;
      var snap = repoKey ? cache.repos[repoKey] : null;
      var evalRes = repo ? evaluateRepoStatus(repo, addon, repoCfgByKey[repoKey], snap, state, catalogByRepo[repoKey]) : {
        repo: '',
        targetRelease: null,
        targetAsset: null,
        latestVersion: '',
        branchManifest: null,
        compatibility: MNPMVersion.checkAppCompatibility(addon.minAppVersion, MNPMNative.appVersion()),
        fallbackUsed: false,
        status: addon.status === 'disabled' ? 'disabled' : (state.pendingRestart[addon.addonid] ? 'pending_restart' : 'unbound'),
        hasUpdate: false,
        ignored: false,
        snapshot: null
      };
      if (evalRes.hasUpdate) updatableCount += 1;

      localItems.push({
        key: addon.addonid,
        addonid: addon.addonid,
        title: addon.title,
        author: addon.author,
        version: addon.version,
        minAppVersion: addon.minAppVersion,
        path: addon.path,
        size: addon.size,
        fileCount: addon.fileCount,
        hasMainJs: addon.hasMainJs,
        hasPanel: addon.hasPanel,
        localStatus: addon.status,
        declaredRepo: addon.declaredRepo,
        repo: evalRes.repo,
        isSelf: addon.addonid === MNPMNative.ADDON_ID,
        channel: repoCfgByKey[repoKey] ? repoCfgByKey[repoKey].channel : 'stable',
        assetPreference: repoCfgByKey[repoKey] ? repoCfgByKey[repoKey].assetPreference : 'auto',
        latestVersion: evalRes.latestVersion,
        targetRelease: evalRes.targetRelease,
        targetAsset: evalRes.targetAsset,
        releases: evalRes.snapshot ? evalRes.snapshot.releases : [],
        repoMeta: evalRes.snapshot ? evalRes.snapshot.meta : null,
        checkedAt: evalRes.snapshot ? evalRes.snapshot.checkedAt : 0,
        lastError: evalRes.snapshot ? evalRes.snapshot.error : '',
        status: evalRes.status,
        hasUpdate: evalRes.hasUpdate,
        ignored: evalRes.ignored,
        compatibility: evalRes.compatibility,
        fallbackUsed: evalRes.fallbackUsed,
        pendingRestart: state.pendingRestart[addon.addonid] || null,
        note: state.notes[addon.addonid] || '',
        groupId: state.pluginGroups[addon.addonid] || '',
        favorite: state.favorites.indexOf(addon.addonid) >= 0,
        backups: MNPMLocalAddons.listBackups(addon.addonid)
      });
    });

    var trackedRepos = state.repos.map(function (cfg) {
      var rKey = cfg.fullName.toLowerCase();
      var local = boundRepoKeys[rKey] || null;
      var snap = cache.repos[rKey] || null;
      var evalRes = evaluateRepoStatus(cfg.fullName, local, cfg, snap, state, catalogByRepo[rKey]);
      var itemKey = local ? local.addonid : ('repo:' + rKey);
      return {
        key: itemKey,
        repo: snap ? snap.fullName : cfg.fullName,
        alias: cfg.alias,
        addonid: local ? local.addonid : ((snap && snap.branchManifest && snap.branchManifest.addonid) || cfg.boundAddonId || ''),
        title: cfg.alias || (local ? local.title : ((snap && snap.branchManifest && snap.branchManifest.title) || (snap && snap.meta && snap.meta.name) || cfg.fullName)),
        author: local ? local.author : ((snap && snap.branchManifest && snap.branchManifest.author) || (snap && snap.meta && snap.meta.owner) || ''),
        description: snap && snap.meta ? snap.meta.description : '',
        stars: snap && snap.meta ? snap.meta.stars : 0,
        installedVersion: local ? local.version : '',
        minAppVersion: (local && local.minAppVersion) || (snap && snap.branchManifest && snap.branchManifest.marginnote_version_min) || '',
        localStatus: local ? local.status : 'not_installed',
        channel: cfg.channel,
        assetPreference: cfg.assetPreference,
        latestVersion: evalRes.latestVersion,
        targetRelease: evalRes.targetRelease,
        targetAsset: evalRes.targetAsset,
        releases: snap ? snap.releases : [],
        repoMeta: snap ? snap.meta : null,
        checkedAt: snap ? snap.checkedAt : 0,
        lastError: snap ? snap.error : '',
        status: evalRes.status,
        hasUpdate: evalRes.hasUpdate,
        ignored: evalRes.ignored,
        compatibility: evalRes.compatibility,
        fallbackUsed: evalRes.fallbackUsed,
        note: state.notes[itemKey] || '',
        groupId: state.pluginGroups[itemKey] || '',
        favorite: state.favorites.indexOf(itemKey) >= 0
      };
    });

    var localById = new Map(allLocal.map(function (addon) { return [addon.addonid, addon]; }));
    var catalogItems = Object.keys(catalogByRepo).map(function (rKey) {
      var entry = catalogByRepo[rKey];
      var local = boundRepoKeys[rKey] || localById.get(entry.addonid) || null;
      var installedFromOtherRepo = Boolean(local && !boundRepoKeys[rKey]);
      var snap = cache.repos[rKey] || null;
      var evalRes = evaluateRepoStatus(entry.repo, local, repoCfgByKey[rKey], snap, state, entry);
      var itemKey = local ? local.addonid : ('repo:' + rKey);
      return {
        key: itemKey,
        id: entry.id,
        addonid: local ? local.addonid : entry.addonid,
        title: entry.name,
        author: entry.author,
        summary: cleanExportText(entry.summary),
        installedFromOtherRepo: installedFromOtherRepo,
        pendingRestart: local ? state.pendingRestart[local.addonid] : null,
        lastError: snap && snap.error,
        tags: entry.tags,
        repo: entry.repo,
        stars: (snap && snap.meta ? snap.meta.stars : 0) || entry.stars,
        installedVersion: local ? local.version : '',
        minAppVersion: (local && local.minAppVersion) || (snap && snap.branchManifest && snap.branchManifest.marginnote_version_min) || '',
        localStatus: local ? local.status : 'not_installed',
        latestVersion: evalRes.latestVersion || entry.version,
        targetRelease: evalRes.targetRelease,
        targetAsset: evalRes.targetAsset,
        releases: snap ? snap.releases : [],
        repoMeta: snap ? snap.meta : null,
        status: installedFromOtherRepo ? local.status : evalRes.status,
        hasUpdate: !installedFromOtherRepo && evalRes.hasUpdate,
        compatibility: evalRes.compatibility,
        favorite: state.favorites.indexOf(itemKey) >= 0,
        note: state.notes[itemKey] || '',
        sourceUrls: entry.sourceUrls
      };
    });

    badgeCount = updatableCount;
    sortLocalItems(localItems);
    return {
      appVersion: MNPMNative.appVersion(),
      osType: MNPMNative.osTypeName(),
      extensionRoot: scan.extensionRoot,
      selfAddonId: MNPMNative.ADDON_ID,
      communityCatalogUrl: MNPMStorage.COMMUNITY_CATALOG_URL,
      updatableCount: updatableCount,
      pendingRestartCount: Object.keys(state.pendingRestart).length,
      localItems: localItems,
      trackedRepos: trackedRepos,
      catalogItems: catalogItems,
      sources: state.sources.map(function (src) {
        return { url: src.url, id: src.id, name: src.name, enabled: src.enabled, addedAt: src.addedAt, kind: src.kind || 'remote' };
      }),
      groups: state.groups,
      settings: Object.assign({}, state.settings, {
        hasGithubToken: Boolean(state.settings.githubToken),
        githubToken: state.settings.githubToken ? ('••••••••' + state.settings.githubToken.slice(-4)) : ''
      })
    };
  }

  async function runPool(items, limit, worker) {
    var idx = 0;
    var results = new Array(items.length);
    async function next() {
      while (idx < items.length) {
        var cur = idx++;
        results[cur] = await worker(items[cur], cur);
      }
    }
    var workers = [];
    for (var i = 0; i < Math.min(limit, items.length); i++) workers.push(next());
    await Promise.all(workers);
    return results;
  }

  async function checkAllUpdates(mainPath, options) {
    var opts = options || {};
    var force = Boolean(opts.force);
    var onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : function () {};
    var state = MNPMStorage.loadState();
    var cache = MNPMStorage.loadCache();

    // 先刷新启用的远程索引源。
    var enabledSources = (state.sources || []).filter(function (s) { return s.enabled && s.kind !== 'file'; });
    for (var sIdx = 0; sIdx < enabledSources.length; sIdx++) {
      try {
        await MNPMGitHub.fetchIndexSource(enabledSources[sIdx].url, { force: force, state: state, cache: cache, skipCacheSave: true });
      } catch (err) {
        MNPMStorage.log('WARN', 'source', '刷新索引源失败: ' + enabledSources[sIdx].url, String(err.message || err));
      }
    }

    var scan = MNPMLocalAddons.scanAll(mainPath);
    var catalogByRepo = buildCatalogEntries(state, cache);
    var repoSet = {};
    var repoList = [];
    function addTarget(repo) {
      var parsed = MNPMVersion.parseGitHubRepo(repo);
      if (!parsed) return;
      var k = parsed.fullName.toLowerCase();
      if (!repoSet[k]) {
        repoSet[k] = true;
        repoList.push(parsed.fullName);
      }
    }

    scan.installed.concat(scan.disabled).forEach(function (addon) {
      var repo = resolveRepoForLocal(addon, state, catalogByRepo);
      if (repo) addTarget(repo);
    });
    state.repos.forEach(function (r) { addTarget(r.fullName); });

    var finished = 0;
    var errors = [];
    await runPool(repoList, 3, async function (fullName) {
      try {
        await MNPMGitHub.inspectRepo(fullName, { force: force, state: state, cache: cache, skipCacheSave: true });
      } catch (err) {
        var msg = String(err.message || err);
        errors.push({ repo: fullName, error: msg });
        var k = fullName.toLowerCase();
        cache.repos[k] = Object.assign(cache.repos[k] || { fullName: fullName, releases: [] }, {
          checkedAt: Date.now(),
          error: msg
        });
        MNPMStorage.log('WARN', 'update', '检查仓库失败: ' + fullName, msg);
      } finally {
        finished += 1;
        onProgress({ stage: 'checking', finished: finished, total: repoList.length, current: fullName });
      }
    });

    MNPMStorage.saveCache(cache);
    MNPMStorage.updateState(function (cur) {
      cur.settings.lastCheckAt = Date.now();
      return cur;
    });

    var snapshot = getMarketSnapshot(mainPath);
    return {
      snapshot: snapshot,
      checkedRepos: repoList.length,
      errors: errors
    };
  }

  function intervalMs(code) {
    if (code === '6h') return 6 * 3600 * 1000;
    if (code === '24h') return 24 * 3600 * 1000;
    if (code === '7d') return 7 * 24 * 3600 * 1000;
    return 0;
  }

  async function maybeAutoCheck(addon, isStartup) {
    try {
      var state = MNPMStorage.loadState();
      var mode = state.settings.checkInterval;
      if (mode === 'off') return;
      var now = Date.now();
      var due = isStartup
        ? (mode === 'startup' || (intervalMs(mode) > 0 && now - (state.settings.lastCheckAt || 0) >= intervalMs(mode)))
        : (intervalMs(mode) > 0 && now - (state.settings.lastCheckAt || 0) >= intervalMs(mode));
      if (!due) return;

      var result = await checkAllUpdates(addon.marketMainPath, { force: false });
      var study = MNPMNative.study(addon);
      if (study && typeof study.refreshAddonCommands === 'function') study.refreshAddonCommands();
      if (result.snapshot.updatableCount > 0 && !sessionNoticeShown) {
        sessionNoticeShown = true;
        MNPMNative.hud(addon, '插件市场：发现 ' + result.snapshot.updatableCount + ' 个插件有新版本', 3.5);
      }
    } catch (err) {
      MNPMStorage.log('WARN', 'scheduler', '后台检查更新失败', String(err.message || err));
    }
  }

  function scheduleBackgroundChecks(addon) {
    stopBackgroundChecks();
    var state = MNPMStorage.loadState();
    if (state.settings.checkInterval === 'off') return;
    // 延迟 4 秒执行首轮检查，避开刚打开学习集时的渲染高峰。
    checkTimer = NSTimer.scheduledTimerWithTimeInterval(4, false, function () {
      maybeAutoCheck(addon, true);
      var ms = intervalMs(MNPMStorage.loadState().settings.checkInterval);
      if (ms > 0) {
        checkTimer = NSTimer.scheduledTimerWithTimeInterval(Math.max(1800, Math.floor(ms / 1000)), true, function () {
          maybeAutoCheck(addon, false);
        });
      }
    });
  }

  function stopBackgroundChecks() {
    if (checkTimer) {
      checkTimer.invalidate();
      checkTimer = null;
    }
  }

  function hasBadgeUpdates() {
    return badgeCount > 0;
  }

  function cleanExportText(val) {
    var text = MNPMNative.isNil(val) ? '' : String(val).trim();
    return text === '[object NSNull]' ? '' : text;
  }

  function exportCatalogJson(mainPath, options) {
    var opts = options || {};
    var snap = getMarketSnapshot(mainPath);
    var map = {};

    function mergeEntry(entry) {
      var repo = cleanExportText(entry && entry.repo);
      if (!repo) return;
      var key = repo.toLowerCase();
      var prev = map[key] || {
        id: '',
        name: '',
        author: '',
        summary: '',
        repo: repo,
        version: '',
        marginnote_version_min: '',
        stars: 0,
        tags: []
      };
      var id = cleanExportText(entry.addonid || entry.id);
      var name = cleanExportText(entry.title || entry.name);
      var author = cleanExportText(entry.author);
      var summary = cleanExportText(entry.summary || entry.description);
      var version = cleanExportText(entry.version);
      var minVer = cleanExportText(entry.marginnote_version_min || entry.minAppVersion);
      var stars = Number(entry.stars) || 0;
      var tags = Array.isArray(entry.tags) ? entry.tags.map(cleanExportText).filter(Boolean) : [];

      if (id) prev.id = id;
      if (name) prev.name = name;
      if (author) prev.author = author;
      if (summary) prev.summary = summary;
      if (version) prev.version = version;
      if (minVer) prev.marginnote_version_min = minVer;
      if (stars > prev.stars) prev.stars = stars;
      tags.forEach(function (t) {
        if (prev.tags.indexOf(t) < 0) prev.tags.push(t);
      });
      map[key] = prev;
    }

    (snap.catalogItems || []).forEach(function (item) {
      var key = cleanExportText(item.repo).toLowerCase();
      // 仅合并已有本地绑定或已追踪仓库的目录标签/摘要元数据，避免把无关订阅源全部混入导出清单。
      var isBoundOrTracked = (snap.localItems || []).some(function (l) { return cleanExportText(l.repo).toLowerCase() === key; }) ||
        (snap.trackedRepos || []).some(function (t) { return cleanExportText(t.repo).toLowerCase() === key; });
      if (isBoundOrTracked) mergeEntry(item);
    });

    (snap.trackedRepos || []).forEach(function (item) {
      mergeEntry({
        repo: item.repo,
        addonid: item.addonid,
        title: item.title,
        author: item.author,
        summary: item.description,
        version: item.latestVersion || item.installedVersion,
        minAppVersion: item.minAppVersion,
        stars: item.stars
      });
    });

    (snap.localItems || []).forEach(function (item) {
      if (!item.repo) return;
      mergeEntry({
        repo: item.repo,
        addonid: item.addonid,
        title: item.title,
        author: item.author,
        summary: item.repoMeta && item.repoMeta.description,
        version: item.latestVersion || item.version,
        minAppVersion: item.minAppVersion,
        stars: item.repoMeta && item.repoMeta.stars
      });
    });

    if (Array.isArray(opts.extraEntries)) {
      opts.extraEntries.forEach(mergeEntry);
    }

    var plugins = Object.keys(map).map(function (k) {
      var e = map[k];
      var out = {
        id: e.id || e.repo,
        name: e.name || e.repo.split('/').pop(),
        author: e.author || e.repo.split('/')[0],
        summary: e.summary,
        repo: e.repo
      };
      if (e.version) out.version = e.version;
      if (e.marginnote_version_min) out.marginnote_version_min = e.marginnote_version_min;
      if (e.stars > 0) out.stars = e.stars;
      if (e.tags.length > 0) out.tags = e.tags;
      return out;
    });

    plugins.sort(function (a, b) {
      return a.name.localeCompare(b.name);
    });

    var catalog = {
      name: cleanExportText(opts.name) || 'MarginNote 插件目录',
      author: cleanExportText(opts.author),
      generatedAt: new Date().toISOString(),
      plugins: plugins
    };

    return {
      count: plugins.length,
      catalog: catalog,
      json: JSON.stringify(catalog, null, 2)
    };
  }

  return {
    bindingCandidates: bindingCandidates,
    getMarketSnapshot: getMarketSnapshot,
    checkAllUpdates: checkAllUpdates,
    scheduleBackgroundChecks: scheduleBackgroundChecks,
    stopBackgroundChecks: stopBackgroundChecks,
    hasBadgeUpdates: hasBadgeUpdates,
    exportCatalogJson: exportCatalogJson
  };
})();
