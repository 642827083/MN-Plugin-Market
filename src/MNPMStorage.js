// 插件市场持久化存储、备份导出/合并导入、脱敏日志管理。
var MNPMStorage = (function () {
  var LEGACY_CATALOG_URL = 'https://raw.githubusercontent.com/642827083/MN-Plugin-Catalog/main/plugins.json';
  var COMMUNITY_CATALOG_URL = 'https://raw.githubusercontent.com/642827083/MN-Plugin-Market/main/catalog/plugins.json';
  var MAX_LOGS = 160;
  var logBuffer = [];

  function defaultSettings() {
    return {
      checkInterval: 'startup',
      githubToken: '',
      proxyMode: 'auto',
      customProxyPrefix: '',
      includePrereleaseDefault: false,
      lastCheckAt: 0,
      lastWorkingRoute: 'direct'
    };
  }

  function defaultState() {
    return {
      schema: 1,
      sources: [],
      repos: [],
      bindings: {},
      favorites: [],
      groups: [],
      pluginGroups: {},
      notes: {},
      ignoredVersions: {},
      pendingRestart: {},
      settings: defaultSettings()
    };
  }

  function rootDir() {
    var dir = MNPMNative.dataDir();
    MNPMNative.ensureDir(dir);
    return dir;
  }

  function statePath() {
    return rootDir() + '/market-state.json';
  }

  function cachePath() {
    return rootDir() + '/github-cache.json';
  }

  function backupsDir() {
    var dir = rootDir() + '/backups';
    MNPMNative.ensureDir(dir);
    return dir;
  }

  function disabledDir() {
    var dir = rootDir() + '/disabled-addons';
    MNPMNative.ensureDir(dir);
    return dir;
  }

  function sourceUrl(url) {
    var clean = String(url || '').trim();
    return clean === LEGACY_CATALOG_URL ? COMMUNITY_CATALOG_URL : clean;
  }

  function normalizeState(raw) {
    var base = defaultState();
    if (!raw || typeof raw !== 'object') return base;

    if (Array.isArray(raw.sources)) {
      var hasCurrentCatalog = raw.sources.some(function (s) { return s && s.url === COMMUNITY_CATALOG_URL; });
      base.sources = raw.sources.filter(function (s) {
        if (!s || typeof s.url !== 'string') return false;
        if (hasCurrentCatalog && s.url.trim() === LEGACY_CATALOG_URL) return false;
        if (s.kind === 'file') return s.url.startsWith('local:') && Array.isArray(s.entries);
        return /^https?:\/\//i.test(s.url);
      }).map(function (s) {
        var source = {
          id: sourceUrl(s.id || s.url),
          name: s.url.trim() === LEGACY_CATALOG_URL && s.name === '乔木的插件目录' ? '乔木Joe的插件目录' : String(s.name || sourceUrl(s.url)),
          url: sourceUrl(s.url),
          enabled: s.enabled !== false,
          addedAt: Number(s.addedAt) || Date.now()
        };
        if (s.kind === 'file') {
          source.kind = 'file';
          source.entries = s.entries.map(MNPMGitHub.normalizeIndexEntry).filter(Boolean);
        }
        return source;
      });
    }

    if (Array.isArray(raw.repos)) {
      var seenRepos = {};
      base.repos = raw.repos.filter(function (r) {
        if (!r || typeof r.fullName !== 'string') return false;
        var parsed = MNPMVersion.parseGitHubRepo(r.fullName);
        if (!parsed) return false;
        var key = parsed.fullName.toLowerCase();
        if (seenRepos[key]) return false;
        seenRepos[key] = true;
        return true;
      }).map(function (r) {
        var parsed = MNPMVersion.parseGitHubRepo(r.fullName);
        return {
          fullName: parsed.fullName,
          alias: typeof r.alias === 'string' ? r.alias : '',
          channel: r.channel === 'prerelease' ? 'prerelease' : 'stable',
          assetPreference: typeof r.assetPreference === 'string' && r.assetPreference ? r.assetPreference : 'auto',
          boundAddonId: typeof r.boundAddonId === 'string' ? r.boundAddonId : '',
          addedAt: Number(r.addedAt) || Date.now()
        };
      });
    }

    if (raw.bindings && typeof raw.bindings === 'object' && !Array.isArray(raw.bindings)) {
      Object.keys(raw.bindings).forEach(function (addonid) {
        var parsed = MNPMVersion.parseGitHubRepo(raw.bindings[addonid]);
        if (addonid && parsed) base.bindings[addonid] = parsed.fullName;
      });
    }

    if (Array.isArray(raw.favorites)) {
      var favSet = {};
      raw.favorites.forEach(function (item) {
        var key = String(item || '').trim();
        if (key && !favSet[key]) {
          favSet[key] = true;
          base.favorites.push(key);
        }
      });
    }

    if (Array.isArray(raw.groups)) {
      var grpSet = {};
      raw.groups.forEach(function (g) {
        if (!g || !g.id || !g.name) return;
        var gid = String(g.id).trim();
        if (gid && !grpSet[gid]) {
          grpSet[gid] = true;
          base.groups.push({ id: gid, name: String(g.name).trim() });
        }
      });
    }

    if (raw.pluginGroups && typeof raw.pluginGroups === 'object' && !Array.isArray(raw.pluginGroups)) {
      Object.keys(raw.pluginGroups).forEach(function (k) {
        if (typeof raw.pluginGroups[k] === 'string' && raw.pluginGroups[k]) {
          base.pluginGroups[k] = raw.pluginGroups[k];
        }
      });
    }

    if (raw.notes && typeof raw.notes === 'object' && !Array.isArray(raw.notes)) {
      Object.keys(raw.notes).forEach(function (k) {
        if (typeof raw.notes[k] === 'string' && raw.notes[k].trim()) {
          base.notes[k] = raw.notes[k].trim().slice(0, 300);
        }
      });
    }

    if (raw.ignoredVersions && typeof raw.ignoredVersions === 'object' && !Array.isArray(raw.ignoredVersions)) {
      Object.keys(raw.ignoredVersions).forEach(function (k) {
        if (typeof raw.ignoredVersions[k] === 'string' && raw.ignoredVersions[k]) {
          base.ignoredVersions[k] = raw.ignoredVersions[k];
        }
      });
    }

    if (raw.pendingRestart && typeof raw.pendingRestart === 'object' && !Array.isArray(raw.pendingRestart)) {
      Object.keys(raw.pendingRestart).forEach(function (k) {
        var entry = raw.pendingRestart[k];
        if (entry && typeof entry === 'object' && entry.version) {
          base.pendingRestart[k] = {
            version: String(entry.version),
            title: String(entry.title || k),
            action: String(entry.action || 'update'),
            at: Number(entry.at) || Date.now()
          };
        }
      });
    }

    if (raw.settings && typeof raw.settings === 'object') {
      var st = raw.settings;
      if (['off', 'startup', '6h', '24h', '7d'].indexOf(st.checkInterval) >= 0) {
        base.settings.checkInterval = st.checkInterval;
      }
      if (typeof st.githubToken === 'string') base.settings.githubToken = st.githubToken.trim();
      if (['auto', 'direct', 'custom'].indexOf(st.proxyMode) >= 0) {
        base.settings.proxyMode = st.proxyMode;
      }
      if (typeof st.customProxyPrefix === 'string') {
        base.settings.customProxyPrefix = st.customProxyPrefix.trim();
      }
      base.settings.includePrereleaseDefault = Boolean(st.includePrereleaseDefault);
      base.settings.lastCheckAt = Number(st.lastCheckAt) || 0;
      if (typeof st.lastWorkingRoute === 'string' && st.lastWorkingRoute) {
        base.settings.lastWorkingRoute = st.lastWorkingRoute;
      }
    }

    return base;
  }

  function loadState() {
    var raw = MNPMNative.readJSON(statePath());
    return normalizeState(raw);
  }

  function saveState(state) {
    var normalized = normalizeState(state);
    if (!MNPMNative.writeJSON(statePath(), normalized)) {
      throw new Error('保存插件市场配置失败');
    }
    return normalized;
  }

  function updateState(mutator) {
    var current = loadState();
    var next = mutator(current) || current;
    return saveState(next);
  }

  function defaultCache() {
    return { schema: 1, repos: {}, sources: {}, readmes: {} };
  }

  function loadCache() {
    var raw = MNPMNative.readJSON(cachePath());
    var base = defaultCache();
    if (!raw || typeof raw !== 'object') return base;
    if (raw.repos && typeof raw.repos === 'object') base.repos = raw.repos;
    if (raw.sources && typeof raw.sources === 'object') base.sources = raw.sources;
    if (base.sources[LEGACY_CATALOG_URL]) {
      if (!base.sources[COMMUNITY_CATALOG_URL]) {
        base.sources[COMMUNITY_CATALOG_URL] = Object.assign({}, base.sources[LEGACY_CATALOG_URL], {
          url: COMMUNITY_CATALOG_URL, fetchedAt: 0, etag: ''
        });
      }
      delete base.sources[LEGACY_CATALOG_URL];
    }
    if (raw.readmes && typeof raw.readmes === 'object') base.readmes = raw.readmes;
    return base;
  }

  function saveCache(cache) {
    var safe = {
      schema: 1,
      repos: cache && cache.repos ? cache.repos : {},
      sources: cache && cache.sources ? cache.sources : {},
      readmes: cache && cache.readmes ? cache.readmes : {}
    };
    MNPMNative.writeJSON(cachePath(), safe);
    return safe;
  }

  function sanitizeText(text) {
    var str = String(text || '');
    // 脱敏 GitHub Token 与本地文档路径前缀。
    str = str.replace(/gh[pousr]_[A-Za-z0-9_]{12,}/g, '[REDACTED_GITHUB_TOKEN]');
    str = str.replace(/github_pat_[A-Za-z0-9_]{12,}/g, '[REDACTED_GITHUB_PAT]');
    str = str.replace(/Bearer\s+[^\s"']+/gi, 'Bearer [REDACTED]');
    try {
      var doc = MNPMNative.value(MNPMNative.app(), 'documentPath');
      if (doc) str = str.split(String(doc)).join('<MN_DOCUMENTS>');
      var tmp = MNPMNative.value(MNPMNative.app(), 'tempPath');
      if (tmp) str = str.split(String(tmp)).join('<MN_TEMP>');
    } catch (_) {}
    return str;
  }

  function log(level, scope, message, detail) {
    var entry = {
      time: new Date().toISOString(),
      level: String(level || 'INFO').toUpperCase(),
      scope: String(scope || 'market'),
      message: sanitizeText(message),
      detail: detail !== undefined ? sanitizeText(typeof detail === 'string' ? detail : JSON.stringify(detail)) : ''
    };
    logBuffer.push(entry);
    if (logBuffer.length > MAX_LOGS) logBuffer.shift();
    console.log('[MNPM][' + entry.level + '][' + entry.scope + '] ' + entry.message + (entry.detail ? ' ' + entry.detail : ''));
  }

  function exportLogs() {
    var header = [
      '=== MN Plugin Market 诊断日志 ===',
      '时间: ' + new Date().toISOString(),
      '系统: ' + MNPMNative.osTypeName() + ' | MN 版本: ' + MNPMNative.appVersion(),
      '条数: ' + logBuffer.length,
      ''
    ];
    var lines = logBuffer.map(function (item) {
      return '[' + item.time + '] [' + item.level + '] [' + item.scope + '] ' + item.message + (item.detail ? ' :: ' + item.detail : '');
    });
    return header.concat(lines).join('\n');
  }

  function exportBackup() {
    var state = loadState();
    var cleanSettings = Object.assign({}, state.settings, { githubToken: '' });
    return {
      format: 'mn-plugin-market-backup/v1',
      exportedAt: new Date().toISOString(),
      sources: state.sources.map(function (source) {
        if (source.kind !== 'file') return source;
        return JSON.parse(JSON.stringify(source, function (_key, value) {
          if (typeof value !== 'string') return value;
          if (state.settings.githubToken) value = value.split(state.settings.githubToken).join('[REDACTED_GITHUB_TOKEN]');
          return sanitizeText(value);
        }));
      }),
      repos: state.repos,
      bindings: state.bindings,
      favorites: state.favorites,
      groups: state.groups,
      pluginGroups: state.pluginGroups,
      notes: state.notes,
      settings: cleanSettings
    };
  }

  function importBackup(payload) {
    var data = typeof payload === 'string' ? JSON.parse(payload) : payload;
    if (!data || typeof data !== 'object' || data.format !== 'mn-plugin-market-backup/v1') {
      throw new Error('备份格式无效：请选择有效的 MN Plugin Market 导出 JSON');
    }
    var incoming = normalizeState(data);
    var stats = { addedRepos: 0, addedSources: 0, mergedNotes: 0, mergedFavorites: 0 };

    updateState(function (cur) {
      var repoMap = {};
      cur.repos.forEach(function (r) { repoMap[r.fullName.toLowerCase()] = r; });
      incoming.repos.forEach(function (r) {
        var key = r.fullName.toLowerCase();
        if (!repoMap[key]) {
          cur.repos.push(r);
          repoMap[key] = r;
          stats.addedRepos += 1;
        }
      });

      var sourceMap = {};
      cur.sources.forEach(function (s) { sourceMap[s.url] = s; });
      incoming.sources.forEach(function (s) {
        if (!sourceMap[s.url]) {
          cur.sources.push(s);
          sourceMap[s.url] = s;
          stats.addedSources += 1;
        }
      });

      Object.keys(incoming.bindings).forEach(function (k) {
        if (!cur.bindings[k]) cur.bindings[k] = incoming.bindings[k];
      });

      var favSet = {};
      cur.favorites.forEach(function (f) { favSet[f] = true; });
      incoming.favorites.forEach(function (f) {
        if (!favSet[f]) {
          cur.favorites.push(f);
          favSet[f] = true;
          stats.mergedFavorites += 1;
        }
      });

      var grpSet = {};
      cur.groups.forEach(function (g) { grpSet[g.id] = true; });
      incoming.groups.forEach(function (g) {
        if (!grpSet[g.id]) {
          cur.groups.push(g);
          grpSet[g.id] = true;
        }
      });

      Object.keys(incoming.pluginGroups).forEach(function (k) {
        if (!cur.pluginGroups[k]) cur.pluginGroups[k] = incoming.pluginGroups[k];
      });

      Object.keys(incoming.notes).forEach(function (k) {
        if (!cur.notes[k] && incoming.notes[k]) {
          cur.notes[k] = incoming.notes[k];
          stats.mergedNotes += 1;
        }
      });

      // 导入不覆盖本地已有 Token，仅合并非敏感策略。
      if (data.settings && typeof data.settings === 'object') {
        if (['off', 'startup', '6h', '24h', '7d'].indexOf(incoming.settings.checkInterval) >= 0) {
          cur.settings.checkInterval = incoming.settings.checkInterval;
        }
        cur.settings.proxyMode = incoming.settings.proxyMode;
        if (incoming.settings.customProxyPrefix) cur.settings.customProxyPrefix = incoming.settings.customProxyPrefix;
        cur.settings.includePrereleaseDefault = incoming.settings.includePrereleaseDefault;
      }
      return cur;
    });

    log('INFO', 'backup', '合并导入配置成功', stats);
    return stats;
  }

  function clearPendingRestart() {
    try {
      var cur = loadState();
      if (cur.pendingRestart && Object.keys(cur.pendingRestart).length > 0) {
        cur.pendingRestart = {};
        saveState(cur);
      }
    } catch (_) {}
  }

  return {
    COMMUNITY_CATALOG_URL: COMMUNITY_CATALOG_URL,
    sourceUrl: sourceUrl,
    defaultSettings: defaultSettings,
    defaultState: defaultState,
    normalizeState: normalizeState,
    rootDir: rootDir,
    backupsDir: backupsDir,
    disabledDir: disabledDir,
    loadState: loadState,
    saveState: saveState,
    updateState: updateState,
    clearPendingRestart: clearPendingRestart,
    loadCache: loadCache,
    saveCache: saveCache,
    sanitizeText: sanitizeText,
    log: log,
    exportLogs: exportLogs,
    exportBackup: exportBackup,
    importBackup: importBackup
  };
})();
