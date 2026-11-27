// 原生层与 WebView 页面之间的异步命令桥接分发。
var MNPMWebCommands = (function () {
  function refreshToolbar(controller) {
    try {
      var study = MNPMNative.study(controller);
      if (study && typeof study.refreshAddonCommands === 'function') study.refreshAddonCommands();
    } catch (_) {}
  }

  function mainPathOf(controller) {
    return controller && controller.addon ? controller.addon.marketMainPath : '';
  }

  function reply(view, requestId, payload, error) {
    MNPMNative.evaluate(
      view,
      'window.__MNPM_BRIDGE_RECEIVE__&&window.__MNPM_BRIDGE_RECEIVE__(' + MNPMNative.script({
        requestId: requestId,
        payload: payload,
        error: error
      }) + ')',
      6
    ).catch(function () {});
  }

  function findItemKey(p) {
    var key = String((p && p.key) || '').trim();
    if (!key) throw new Error('缺少插件标识');
    return key;
  }

  var handlers = {
    getMarketState: async function (controller) {
      return MNPMUpdater.getMarketSnapshot(mainPathOf(controller));
    },

    checkUpdates: async function (controller, p) {
      var res = await MNPMUpdater.checkAllUpdates(mainPathOf(controller), {
        force: Boolean(p && p.force),
        onProgress: function (info) {
          MNPMPanel.postEvent(controller, 'progress', info);
        }
      });
      refreshToolbar(controller);
      return res;
    },

    inspectCatalogRepo: async function (controller, p) {
      await MNPMGitHub.inspectRepo(p.repo, { force: true });
      return MNPMUpdater.getMarketSnapshot(mainPathOf(controller));
    },

    addRepo: async function (controller, p) {
      var parsed = MNPMVersion.parseGitHubRepo(p && p.repo);
      if (!parsed) throw new Error('请输入有效的 GitHub 仓库地址（例如 owner/repo 或完整 GitHub 链接）');
      var channel = p && p.channel === 'prerelease' ? 'prerelease' : 'stable';
      var assetPref = p && typeof p.assetPreference === 'string' && p.assetPreference ? p.assetPreference : 'auto';
      var bindAddonId = p && typeof p.bindAddonId === 'string' ? p.bindAddonId.trim() : '';

      var snap = await MNPMGitHub.inspectRepo(parsed.fullName, { force: true });
      var detectedId = bindAddonId || (snap.branchManifest && snap.branchManifest.addonid) || '';

      MNPMStorage.updateState(function (cur) {
        var existing = null;
        cur.repos.forEach(function (r) {
          if (r.fullName.toLowerCase() === snap.fullName.toLowerCase()) existing = r;
        });
        if (!existing) {
          cur.repos.push({
            fullName: snap.fullName,
            alias: p && typeof p.alias === 'string' ? p.alias.trim() : '',
            channel: channel,
            assetPreference: assetPref,
            boundAddonId: detectedId,
            addedAt: Date.now()
          });
        } else {
          existing.channel = channel;
          existing.assetPreference = assetPref;
          if (detectedId) existing.boundAddonId = detectedId;
        }
        if (bindAddonId) cur.bindings[bindAddonId] = snap.fullName;
        return cur;
      });

      refreshToolbar(controller);
      return {
        repo: snap,
        snapshot: MNPMUpdater.getMarketSnapshot(mainPathOf(controller))
      };
    },

    removeRepo: async function (controller, p) {
      var parsed = MNPMVersion.parseGitHubRepo(p && p.repo);
      if (!parsed) throw new Error('无效的仓库名');
      var key = parsed.fullName.toLowerCase();
      MNPMStorage.updateState(function (cur) {
        cur.repos = cur.repos.filter(function (r) { return r.fullName.toLowerCase() !== key; });
        Object.keys(cur.bindings).forEach(function (addonid) {
          if (cur.bindings[addonid].toLowerCase() === key) delete cur.bindings[addonid];
        });
        return cur;
      });
      refreshToolbar(controller);
      return MNPMUpdater.getMarketSnapshot(mainPathOf(controller));
    },

    updateRepoConfig: async function (controller, p) {
      var parsed = MNPMVersion.parseGitHubRepo(p && p.repo);
      if (!parsed) throw new Error('无效的仓库名');
      var key = parsed.fullName.toLowerCase();
      MNPMStorage.updateState(function (cur) {
        var found = null;
        cur.repos.forEach(function (r) {
          if (r.fullName.toLowerCase() === key) found = r;
        });
        if (!found) {
          found = {
            fullName: parsed.fullName,
            alias: '',
            channel: 'stable',
            assetPreference: 'auto',
            boundAddonId: '',
            addedAt: Date.now()
          };
          cur.repos.push(found);
        }
        if (p.channel === 'stable' || p.channel === 'prerelease') found.channel = p.channel;
        if (typeof p.assetPreference === 'string' && p.assetPreference) found.assetPreference = p.assetPreference;
        if (typeof p.alias === 'string') found.alias = p.alias.trim();
        return cur;
      });
      refreshToolbar(controller);
      return MNPMUpdater.getMarketSnapshot(mainPathOf(controller));
    },

    bindLocalAddon: async function (controller, p) {
      var addonid = String((p && p.addonid) || '').trim();
      if (!addonid) throw new Error('缺少 addonid');
      var repoRaw = String((p && p.repo) || '').trim();
      if (!repoRaw) {
        MNPMStorage.updateState(function (cur) {
          delete cur.bindings[addonid];
          cur.repos.forEach(function (r) { if (r.boundAddonId === addonid) r.boundAddonId = ''; });
          return cur;
        });
        refreshToolbar(controller);
        return MNPMUpdater.getMarketSnapshot(mainPathOf(controller));
      }

      var parsed = MNPMVersion.parseGitHubRepo(repoRaw);
      if (!parsed) throw new Error('无效的 GitHub 仓库地址');
      var snap = await MNPMGitHub.inspectRepo(parsed.fullName, { force: true });
      MNPMStorage.updateState(function (cur) {
        cur.bindings[addonid] = snap.fullName;
        var has = cur.repos.some(function (r) { return r.fullName.toLowerCase() === snap.fullName.toLowerCase(); });
        if (!has) {
          cur.repos.push({
            fullName: snap.fullName,
            alias: '',
            channel: 'stable',
            assetPreference: 'auto',
            boundAddonId: addonid,
            addedAt: Date.now()
          });
        }
        return cur;
      });
      refreshToolbar(controller);
      return MNPMUpdater.getMarketSnapshot(mainPathOf(controller));
    },

    addSource: async function (controller, p) {
      var url = MNPMStorage.sourceUrl(p && p.url);
      if (!/^https?:\/\/[^\s]+$/i.test(url)) throw new Error('请输入有效的 HTTP/HTTPS 索引源 URL');
      var fetched = await MNPMGitHub.fetchIndexSource(url, { force: true });
      var name = String((p && p.name) || fetched.name || url).trim();
      MNPMStorage.updateState(function (cur) {
        var existing = null;
        cur.sources.forEach(function (s) { if (s.url === url) existing = s; });
        if (existing) {
          existing.name = name;
          existing.enabled = true;
        } else {
          cur.sources.push({ id: url, name: name, url: url, enabled: true, addedAt: Date.now() });
        }
        return cur;
      });
      refreshToolbar(controller);
      return MNPMUpdater.getMarketSnapshot(mainPathOf(controller));
    },

    importCatalogFile: async function (controller, p) {
      var source = MNPMGitHub.parseCatalogFile(p.json, p.filename);
      var updated = false;
      MNPMStorage.updateState(function (state) {
        var existing = state.sources.find(function (s) { return s.url === source.url; });
        if (existing) {
          existing.entries = source.entries;
          updated = true;
        } else {
          state.sources.push(source);
        }
        return state;
      });
      refreshToolbar(controller);
      return { updated: updated, count: source.entries.length, snapshot: MNPMUpdater.getMarketSnapshot(mainPathOf(controller)) };
    },

    toggleSource: async function (controller, p) {
      var url = String((p && p.url) || '').trim();
      MNPMStorage.updateState(function (cur) {
        cur.sources.forEach(function (s) {
          if (s.url === url) s.enabled = p && typeof p.enabled === 'boolean' ? p.enabled : !s.enabled;
        });
        return cur;
      });
      refreshToolbar(controller);
      return MNPMUpdater.getMarketSnapshot(mainPathOf(controller));
    },

    removeSource: async function (controller, p) {
      var url = String((p && p.url) || '').trim();
      MNPMStorage.updateState(function (cur) {
        cur.sources = cur.sources.filter(function (s) { return s.url !== url; });
        return cur;
      });
      refreshToolbar(controller);
      return MNPMUpdater.getMarketSnapshot(mainPathOf(controller));
    },

    installAddon: async function (controller, p) {
      if (!p || !p.url) throw new Error('缺少安装包下载地址');
      var res = await MNPMLocalAddons.installFromUrl(mainPathOf(controller), p.url, {
        expectedAddonId: p.expectedAddonId || '',
        repo: p.repo || '',
        apiUrl: p.apiUrl || '',
        forceIncompatible: Boolean(p.forceIncompatible)
      }, function (info) {
        MNPMPanel.postEvent(controller, 'progress', Object.assign({ target: p.expectedAddonId || p.repo || '' }, info));
      });
      refreshToolbar(controller);
      return {
        install: res,
        snapshot: MNPMUpdater.getMarketSnapshot(mainPathOf(controller))
      };
    },

    disableAddon: async function (controller, p) {
      var res = MNPMLocalAddons.disableAddon(mainPathOf(controller), p && p.addonid);
      refreshToolbar(controller);
      return { action: res, snapshot: MNPMUpdater.getMarketSnapshot(mainPathOf(controller)) };
    },

    enableAddon: async function (controller, p) {
      var res = MNPMLocalAddons.enableAddon(mainPathOf(controller), p && p.addonid);
      refreshToolbar(controller);
      return { action: res, snapshot: MNPMUpdater.getMarketSnapshot(mainPathOf(controller)) };
    },

    uninstallAddon: async function (controller, p) {
      var res = MNPMLocalAddons.uninstallAddon(mainPathOf(controller), p && p.addonid);
      refreshToolbar(controller);
      return { action: res, snapshot: MNPMUpdater.getMarketSnapshot(mainPathOf(controller)) };
    },

    restoreBackup: async function (controller, p) {
      var res = MNPMLocalAddons.restoreBackup(mainPathOf(controller), p && p.addonid, p && p.backupName);
      refreshToolbar(controller);
      return { action: res, snapshot: MNPMUpdater.getMarketSnapshot(mainPathOf(controller)) };
    },

    fetchReadme: async function (_controller, p) {
      var text = await MNPMGitHub.fetchReadme(p && p.repo, { force: Boolean(p && p.force) });
      return { markdown: text };
    },

    toggleFavorite: async function (controller, p) {
      var key = findItemKey(p);
      MNPMStorage.updateState(function (cur) {
        var idx = cur.favorites.indexOf(key);
        if (idx >= 0) cur.favorites.splice(idx, 1);
        else cur.favorites.push(key);
        return cur;
      });
      return MNPMUpdater.getMarketSnapshot(mainPathOf(controller));
    },

    saveNote: async function (controller, p) {
      var key = findItemKey(p);
      var note = String((p && p.note) || '').trim().slice(0, 300);
      MNPMStorage.updateState(function (cur) {
        if (note) cur.notes[key] = note;
        else delete cur.notes[key];
        return cur;
      });
      return MNPMUpdater.getMarketSnapshot(mainPathOf(controller));
    },

    createGroup: async function (controller, p) {
      var name = String((p && p.name) || '').trim().slice(0, 40);
      if (!name) throw new Error('分组名称不能为空');
      var id = 'grp_' + Date.now().toString(36);
      MNPMStorage.updateState(function (cur) {
        cur.groups.push({ id: id, name: name });
        return cur;
      });
      return MNPMUpdater.getMarketSnapshot(mainPathOf(controller));
    },

    deleteGroup: async function (controller, p) {
      var id = String((p && p.id) || '').trim();
      MNPMStorage.updateState(function (cur) {
        cur.groups = cur.groups.filter(function (g) { return g.id !== id; });
        Object.keys(cur.pluginGroups).forEach(function (k) {
          if (cur.pluginGroups[k] === id) delete cur.pluginGroups[k];
        });
        return cur;
      });
      return MNPMUpdater.getMarketSnapshot(mainPathOf(controller));
    },

    assignGroup: async function (controller, p) {
      var key = findItemKey(p);
      var groupId = String((p && p.groupId) || '').trim();
      MNPMStorage.updateState(function (cur) {
        if (groupId) cur.pluginGroups[key] = groupId;
        else delete cur.pluginGroups[key];
        return cur;
      });
      return MNPMUpdater.getMarketSnapshot(mainPathOf(controller));
    },

    ignoreVersion: async function (controller, p) {
      var key = findItemKey(p);
      var ver = String((p && p.version) || '').trim();
      MNPMStorage.updateState(function (cur) {
        if (ver) cur.ignoredVersions[key] = ver;
        else delete cur.ignoredVersions[key];
        return cur;
      });
      refreshToolbar(controller);
      return MNPMUpdater.getMarketSnapshot(mainPathOf(controller));
    },

    saveSettings: async function (controller, p) {
      var data = p || {};
      if (data.customProxyPrefix !== undefined) {
        var check = MNPMNetwork.validateProxyPrefix(data.customProxyPrefix);
        if (!check.ok) throw new Error(check.error);
        data.customProxyPrefix = check.value;
      }
      MNPMStorage.updateState(function (cur) {
        if (['off', 'startup', '6h', '24h', '7d'].indexOf(data.checkInterval) >= 0) {
          cur.settings.checkInterval = data.checkInterval;
        }
        if (['auto', 'direct', 'custom'].indexOf(data.proxyMode) >= 0) {
          cur.settings.proxyMode = data.proxyMode;
        }
        if (data.customProxyPrefix !== undefined) {
          cur.settings.customProxyPrefix = data.customProxyPrefix;
        }
        if (typeof data.includePrereleaseDefault === 'boolean') {
          cur.settings.includePrereleaseDefault = data.includePrereleaseDefault;
        }
        if (data.tokenProvided === true) {
          cur.settings.githubToken = String(data.githubToken || '').trim();
        }
        return cur;
      });
      if (controller.addon) MNPMUpdater.scheduleBackgroundChecks(controller.addon);
      return MNPMUpdater.getMarketSnapshot(mainPathOf(controller));
    },

    exportBackup: async function () {
      return { json: JSON.stringify(MNPMStorage.exportBackup(), null, 2) };
    },

    importBackup: async function (controller, p) {
      var stats = MNPMStorage.importBackup(p && p.json);
      refreshToolbar(controller);
      return { stats: stats, snapshot: MNPMUpdater.getMarketSnapshot(mainPathOf(controller)) };
    },

    exportLogs: async function () {
      return { text: MNPMStorage.exportLogs() };
    },

    scanGitHubUser: async function (controller, p) {
      var result = await MNPMGitHub.scanUserRepos(p && p.username, {
        includeForks: Boolean(p && p.includeForks)
      });
      var snap = MNPMUpdater.getMarketSnapshot(mainPathOf(controller));
      var trackedSet = {};
      (snap.trackedRepos || []).forEach(function (r) { trackedSet[String(r.repo || '').toLowerCase()] = true; });
      var installedById = {};
      var installedByRepo = {};
      (snap.localItems || []).forEach(function (it) {
        installedById[it.addonid] = it;
        if (it.repo) installedByRepo[String(it.repo).toLowerCase()] = it;
      });
      result.plugins = result.plugins.map(function (pl) {
        var rKey = String(pl.repo || '').toLowerCase();
        var local = installedByRepo[rKey] || (pl.addonid ? installedById[pl.addonid] : null);
        return Object.assign({}, pl, {
          alreadyTracked: Boolean(trackedSet[rKey]),
          alreadyInstalled: Boolean(local),
          installedVersion: local ? local.version : ''
        });
      });
      return result;
    },

    importScannedRepos: async function (controller, p) {
      var list = p && Array.isArray(p.items) ? p.items : [];
      if (list.length === 0) throw new Error('请至少选择一个要追踪的仓库');
      var added = 0;
      var scan = MNPMLocalAddons.scanAll(mainPathOf(controller));
      var localIds = {};
      scan.installed.concat(scan.disabled).forEach(function (it) { localIds[it.addonid] = true; });

      MNPMStorage.updateState(function (cur) {
        var existing = {};
        cur.repos.forEach(function (r) { existing[r.fullName.toLowerCase()] = r; });
        list.forEach(function (entry) {
          var parsed = MNPMVersion.parseGitHubRepo(entry && (entry.repo || entry.fullName));
          if (!parsed) return;
          var key = parsed.fullName.toLowerCase();
          var addonid = entry.addonid ? String(entry.addonid).trim() : '';
          if (!existing[key]) {
            var rec = {
              fullName: parsed.fullName,
              alias: '',
              channel: entry.channel === 'prerelease' ? 'prerelease' : 'stable',
              assetPreference: 'auto',
              boundAddonId: addonid,
              addedAt: Date.now()
            };
            cur.repos.push(rec);
            existing[key] = rec;
            added += 1;
          }
          if (addonid && localIds[addonid] && !cur.bindings[addonid]) {
            cur.bindings[addonid] = parsed.fullName;
          }
        });
        return cur;
      });

      refreshToolbar(controller);
      return {
        added: added,
        snapshot: MNPMUpdater.getMarketSnapshot(mainPathOf(controller))
      };
    },

    getBindingCandidates: async function (controller, p) {
      return MNPMUpdater.bindingCandidates(mainPathOf(controller), MNPMStorage.loadState(), p && p.sourceUrl);
    },

    bindInstalledRepos: async function (controller, p) {
      var mainPath = mainPathOf(controller);
      var items = p && p.items;
      if (!Array.isArray(items) || !items.length) throw new Error('请先选择要绑定的插件');
      var bound = 0;
      MNPMStorage.updateState(function (state) {
        var candidates = new Map(MNPMUpdater.bindingCandidates(mainPath, state, p.sourceUrl).map(function (row) {
          return [row.addonid, row.repos];
        }));
        var configs = new Map(state.repos.map(function (cfg) { return [cfg.fullName.toLowerCase(), cfg]; }));
        items.forEach(function (item) {
          var id = item.addonid;
          if (state.bindings[id] === item.repo) return;
          if (!(candidates.get(id) || []).includes(item.repo) || state.bindings[id]) {
            throw new Error('可绑定仓库已变化，请重新打开批量绑定');
          }
          var key = item.repo.toLowerCase();
          var cfg = configs.get(key);
          if (cfg && cfg.boundAddonId && cfg.boundAddonId !== id) throw new Error('同一仓库只能绑定一个插件，请调整所选项目');
          if (!cfg) {
            cfg = { fullName: item.repo, channel: state.settings.includePrereleaseDefault ? 'prerelease' : 'stable', assetPreference: 'auto', addedAt: Date.now() };
            state.repos.push(cfg);
            configs.set(key, cfg);
          }
          cfg.boundAddonId = id;
          state.bindings[id] = item.repo;
          bound++;
        });
        return state;
      });
      refreshToolbar(controller);
      return { bound: bound, snapshot: MNPMUpdater.getMarketSnapshot(mainPath) };
    },

    saveCatalogFile: async function (_controller, p) {
      var app = MNPMNative.app();
      if (typeof app.saveFileWithUti !== 'function') throw new Error('当前 MarginNote 无法打开文件保存窗口，可使用“复制 JSON”');
      var json = p && p.json;
      try {
        if (typeof json !== 'string' || !Array.isArray(JSON.parse(json).plugins)) throw new Error();
      } catch (_) {
        throw new Error('目录预览无效，请重新生成');
      }
      var path = MNPMNative.tempDir() + '/catalog_' + MNPMNative.token() + '/plugins.json';
      if (!MNPMNative.writeText(path, json)) throw new Error('写入 plugins.json 失败，请重试');
      app.saveFileWithUti(path, 'public.json');
      return { ok: true };
    },

    exportCatalogJson: async function (controller, p) {
      return MNPMUpdater.exportCatalogJson(mainPathOf(controller), p || {});
    },

    cleanupTemp: async function () {
      return MNPMLocalAddons.cleanupTempAndResiduals();
    },

    openExternalUrl: async function (_controller, p) {
      if (!MNPMNative.openExternalURL(p && p.url)) {
        throw new Error('仅支持打开有效的 HTTP / HTTPS 外部链接');
      }
      return { ok: true };
    }
  };

  function dispatch(controller, request, view) {
    if (!request || request.token !== controller.panelToken || typeof request.requestId !== 'string' || request.requestId.length > 120) {
      return;
    }
    var fn = Object.prototype.hasOwnProperty.call(handlers, request.command) ? handlers[request.command] : null;
    if (!fn) {
      reply(view, request.requestId, null, '不支持的插件市场命令：' + String(request.command || ''));
      return;
    }
    Promise.resolve().then(function () {
      return fn(controller, request.payload || {});
    }).then(function (result) {
      reply(view, request.requestId, result, null);
    }, function (error) {
      var msg = String((error && error.message) || error || '操作失败');
      MNPMStorage.log('ERROR', 'command:' + request.command, msg);
      reply(view, request.requestId, null, msg);
    });
  }

  function local(controller, address, view) {
    if (!controller.visible || controller.disposed || view !== controller.webView || typeof address !== 'string') {
      return false;
    }
    var inlineMatch = /^mnmarket:\/\/bridge\?payload=(.+)$/.exec(address);
    if (inlineMatch) {
      try {
        var req = JSON.parse(decodeURIComponent(inlineMatch[1]));
        dispatch(controller, req, view);
      } catch (_) {}
      return true;
    }
    // 支持大体积备份导入通过 outbox 引用读取，绕开 URL 长度上限。
    var refMatch = /^mnmarket:\/\/bridge\?ref=([^&]+)&token=([^&]+)$/.exec(address);
    if (refMatch) {
      var refId = decodeURIComponent(refMatch[1]);
      var refToken = decodeURIComponent(refMatch[2]);
      if (refToken !== controller.panelToken) return true;
      MNPMNative.evaluate(view, 'window.__MNPM_CONSUME_OUTBOX__&&window.__MNPM_CONSUME_OUTBOX__(' + MNPMNative.script(refId) + ')', 5)
        .then(function (raw) {
          var reqObj = typeof raw === 'string' ? JSON.parse(raw) : raw;
          dispatch(controller, reqObj, view);
        })
        .catch(function (err) {
          reply(view, refId, null, String((err && err.message) || err));
        });
      return true;
    }
    return false;
  }

  return { local: local, handlers: handlers };
})();
