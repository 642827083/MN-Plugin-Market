// 本地插件扫描、.mnaddon 校验下载替换、备份回滚与停用归档管理。
var MNPMLocalAddons = (function () {
  function validAddonId(id) {
    return typeof id === 'string' && /^[a-zA-Z0-9._-]{2,120}$/.test(id) && id.indexOf('..') < 0;
  }

  function extractDeclaredRepo(manifest) {
    if (!manifest || typeof manifest !== 'object') return '';
    var candidates = [manifest.repository, manifest.repo, manifest.github, manifest.homepage, manifest.url];
    for (var i = 0; i < candidates.length; i++) {
      var candidate = candidates[i];
      if (candidate && typeof candidate === 'object' && candidate.url) candidate = candidate.url;
      var parsed = MNPMVersion.parseGitHubRepo(candidate);
      if (parsed) return parsed.fullName;
    }
    return '';
  }

  function scanFolder(rootPath, statusLabel) {
    if (!rootPath || !MNPMNative.exists(rootPath)) return [];
    var names = MNPMNative.listDir(rootPath);
    var out = [];
    for (var i = 0; i < names.length; i++) {
      var folder = names[i];
      var fullPath = rootPath + '/' + folder;
      if (!MNPMNative.isDirectory(fullPath)) continue;
      var manifestPath = fullPath + '/mnaddon.json';
      if (!MNPMNative.exists(manifestPath)) continue;
      var manifest = MNPMNative.readJSON(manifestPath);
      if (!manifest || !manifest.addonid) continue;
      var stats = MNPMNative.dirStats(fullPath);
      out.push({
        addonid: String(manifest.addonid),
        title: String(manifest.title || manifest.addonid),
        author: String(manifest.author || ''),
        version: MNPMVersion.normalizeTag(manifest.version || ''),
        rawVersion: String(manifest.version || ''),
        minAppVersion: String(manifest.marginnote_version_min || ''),
        folderName: folder,
        path: fullPath,
        size: stats.size,
        fileCount: stats.fileCount,
        hasMainJs: MNPMNative.exists(fullPath + '/main.js'),
        hasPanel: Boolean(manifest.panel && MNPMNative.exists(fullPath + '/' + String(manifest.panel).replace(/^\/+/, ''))),
        declaredRepo: extractDeclaredRepo(manifest),
        status: statusLabel
      });
    }
    out.sort(function (a, b) {
      return a.title.localeCompare(b.title);
    });
    return out;
  }

  function scanAll(mainPath) {
    var extRoot = MNPMNative.extensionRoot(mainPath);
    var installed = scanFolder(extRoot, 'installed');
    var disabled = scanFolder(MNPMStorage.disabledDir(), 'disabled');
    return {
      extensionRoot: extRoot,
      installed: installed,
      disabled: disabled
    };
  }

  function findExtractedRoot(extractDir) {
    if (MNPMNative.exists(extractDir + '/mnaddon.json')) return extractDir;
    var children = MNPMNative.listDir(extractDir);
    var dirs = children.filter(function (name) {
      return MNPMNative.isDirectory(extractDir + '/' + name);
    });
    if (dirs.length === 1 && MNPMNative.exists(extractDir + '/' + dirs[0] + '/mnaddon.json')) {
      return extractDir + '/' + dirs[0];
    }
    return '';
  }

  function listBackups(addonid) {
    if (!validAddonId(addonid)) return [];
    var dir = MNPMStorage.backupsDir() + '/' + addonid;
    if (!MNPMNative.exists(dir)) return [];
    var entries = MNPMNative.listDir(dir).filter(function (name) {
      return MNPMNative.isDirectory(dir + '/' + name) && MNPMNative.exists(dir + '/' + name + '/mnaddon.json');
    });
    entries.sort().reverse();
    return entries.map(function (name) {
      var path = dir + '/' + name;
      var manifest = MNPMNative.readJSON(path + '/mnaddon.json') || {};
      return {
        backupName: name,
        path: path,
        version: MNPMVersion.normalizeTag(manifest.version || ''),
        title: String(manifest.title || addonid)
      };
    });
  }

  function pruneBackups(addonid, keepCount) {
    var backups = listBackups(addonid);
    for (var i = keepCount; i < backups.length; i++) {
      MNPMNative.trashItem(backups[i].path, 'old_backup');
    }
  }

  function findAddonFolderById(rootPath, addonid) {
    if (!rootPath || !addonid || !MNPMNative.exists(rootPath)) return '';
    var direct = rootPath + '/' + addonid;
    if (MNPMNative.isDirectory(direct)) {
      var directManifest = MNPMNative.readJSON(direct + '/mnaddon.json');
      if (!directManifest || !directManifest.addonid || String(directManifest.addonid) === addonid) {
        return direct;
      }
    }
    var names = MNPMNative.listDir(rootPath);
    for (var i = 0; i < names.length; i++) {
      var candidate = rootPath + '/' + names[i];
      if (!MNPMNative.isDirectory(candidate)) continue;
      var manifest = MNPMNative.readJSON(candidate + '/mnaddon.json');
      if (manifest && String(manifest.addonid || '') === addonid) return candidate;
    }
    return '';
  }

  function replaceAddonDirectory(sourceFolder, addonid, targetBaseDir, actionName) {
    var existingPath = findAddonFolderById(targetBaseDir, addonid);
    var targetPath = targetBaseDir + '/' + addonid;
    var backupPath = '';
    if (existingPath && MNPMNative.exists(existingPath)) {
      var oldManifest = MNPMNative.readJSON(existingPath + '/mnaddon.json') || {};
      var oldVer = MNPMVersion.normalizeTag(oldManifest.version || 'unknown').replace(/[^a-zA-Z0-9._-]/g, '_');
      var addonBackupRoot = MNPMStorage.backupsDir() + '/' + addonid;
      MNPMNative.ensureDir(addonBackupRoot);
      backupPath = addonBackupRoot + '/' + Date.now() + '_v' + (oldVer || '0');
      if (!MNPMNative.moveItem(existingPath, backupPath)) {
        throw new Error('备份现有插件目录失败，已取消替换');
      }
    }

    if (!MNPMNative.moveItem(sourceFolder, targetPath)) {
      // 移动失败时立即尝试恢复旧版本，保障插件不被破坏。
      if (backupPath && MNPMNative.exists(backupPath)) {
        MNPMNative.moveItem(backupPath, targetPath);
      }
      throw new Error('写入新插件目录失败，已自动回滚原版本');
    }

    if (backupPath) pruneBackups(addonid, 2);
    MNPMStorage.log('INFO', 'installer', actionName + '完成: ' + addonid, { backup: Boolean(backupPath) });
    return { targetPath: targetPath, backupPath: backupPath };
  }

  async function installFromUrl(mainPath, url, options, onProgress) {
    var opts = options || {};
    var emit = typeof onProgress === 'function' ? onProgress : function () {};
    var extRoot = MNPMNative.extensionRoot(mainPath);
    if (!extRoot) throw new Error('无法定位 MarginNote 插件目录');
    if (typeof ZipArchive === 'undefined' || typeof ZipArchive.unzipFileAtPathToDestination !== 'function') {
      throw new Error('当前环境缺少 ZipArchive 解压接口');
    }

    var state = MNPMStorage.loadState();
    emit({ stage: 'downloading', message: '正在从 GitHub 下载安装包...' });
    var download;
    try {
      download = await MNPMNetwork.downloadAddonData(url, { settings: state.settings, timeoutSeconds: 60 });
    } catch (firstErr) {
      if (opts.apiUrl && state.settings.githubToken) {
        download = await MNPMNetwork.downloadAddonData(opts.apiUrl, { settings: state.settings, timeoutSeconds: 60 });
      } else {
        throw firstErr;
      }
    }
    if (download.routeId && download.routeId !== state.settings.lastWorkingRoute) {
      MNPMStorage.updateState(function (s) { s.settings.lastWorkingRoute = download.routeId; return s; });
    }

    var workDir = MNPMNative.tempDir() + '/install_' + Date.now() + '_' + Math.floor(Math.random() * 10000);
    MNPMNative.ensureDir(workDir);
    var zipPath = workDir + '/package.mnaddon';
    var extractDir = workDir + '/extracted';

    try {
      emit({ stage: 'verifying', message: '正在校验安装包完整性...' });
      if (!download.data.writeToFileAtomically(zipPath, true)) {
        throw new Error('临时安装包写入失败');
      }
      MNPMNative.ensureDir(extractDir);
      if (!ZipArchive.unzipFileAtPathToDestination(zipPath, extractDir)) {
        throw new Error('解压 .mnaddon 压缩包失败，请检查文件是否完整');
      }

      var packageRoot = findExtractedRoot(extractDir);
      if (!packageRoot) throw new Error('安装包内缺少 mnaddon.json');
      var manifest = MNPMNative.readJSON(packageRoot + '/mnaddon.json');
      if (!manifest || !validAddonId(manifest.addonid)) {
        throw new Error('安装包 mnaddon.json 缺少有效的 addonid');
      }
      var addonid = String(manifest.addonid);
      if (opts.expectedAddonId && addonid !== opts.expectedAddonId) {
        throw new Error('包内 addonid（' + addonid + '）与目标插件（' + opts.expectedAddonId + '）不一致，已阻止覆盖');
      }

      var version = MNPMVersion.normalizeTag(manifest.version || '');
      var compat = MNPMVersion.checkAppCompatibility(manifest.marginnote_version_min, MNPMNative.appVersion());
      if (!compat.compatible && !opts.forceIncompatible) {
        throw new Error('该版本要求 MarginNote >= ' + compat.minVersion + '（当前 ' + compat.currentVersion + '），如需强行安装请在版本列表中确认');
      }

      emit({ stage: 'installing', message: '正在备份旧版本并替换目录...' });
      // 如果插件当前处于停用归档区，升级时仍恢复为已安装并清掉旧停用目录。
      var disabledCopy = findAddonFolderById(MNPMStorage.disabledDir(), addonid);
      var wasDisabled = Boolean(disabledCopy && MNPMNative.exists(disabledCopy));
      var existingInstalled = findAddonFolderById(extRoot, addonid);
      var hadInstalled = Boolean(existingInstalled && MNPMNative.exists(existingInstalled));
      replaceAddonDirectory(packageRoot, addonid, extRoot, hadInstalled ? '更新插件' : '安装插件');
      if (wasDisabled) MNPMNative.trashItem(disabledCopy, 'disabled_replaced');

      var repoFull = opts.repo ? (MNPMVersion.parseGitHubRepo(opts.repo) || {}).fullName : '';
      MNPMStorage.updateState(function (cur) {
        if (repoFull) {
          cur.bindings[addonid] = repoFull;
          cur.repos.forEach(function (r) {
            if (r.fullName.toLowerCase() === repoFull.toLowerCase() && !r.boundAddonId) r.boundAddonId = addonid;
          });
        }
        cur.pendingRestart[addonid] = {
          version: version,
          title: String(manifest.title || addonid),
          action: hadInstalled ? 'update' : 'install',
          at: Date.now()
        };
        delete cur.ignoredVersions[addonid];
        return cur;
      });

      emit({ stage: 'done', message: '安装成功，重启 MarginNote 后生效' });
      return {
        ok: true,
        addonid: addonid,
        title: String(manifest.title || addonid),
        author: String(manifest.author || ''),
        version: version,
        minAppVersion: String(manifest.marginnote_version_min || ''),
        bytes: download.size,
        routeId: download.routeId,
        restartRequired: true
      };
    } finally {
      MNPMNative.trashItem(workDir, 'install_work');
    }
  }

  function disableAddon(mainPath, addonid) {
    if (!validAddonId(addonid)) throw new Error('无效的插件 ID');
    if (addonid === MNPMNative.ADDON_ID) throw new Error('不能在插件市场内部停用市场自身');
    var extRoot = MNPMNative.extensionRoot(mainPath);
    var src = findAddonFolderById(extRoot, addonid);
    if (!src || !MNPMNative.exists(src)) throw new Error('未在安装目录找到该插件');
    var manifest = MNPMNative.readJSON(src + '/mnaddon.json') || {};
    var dst = MNPMStorage.disabledDir() + '/' + addonid;
    if (MNPMNative.exists(dst)) MNPMNative.trashItem(dst, 'old_disabled');
    if (!MNPMNative.moveItem(src, dst)) throw new Error('停用插件失败');

    MNPMStorage.updateState(function (cur) {
      cur.pendingRestart[addonid] = {
        version: MNPMVersion.normalizeTag(manifest.version || ''),
        title: String(manifest.title || addonid),
        action: 'disable',
        at: Date.now()
      };
      return cur;
    });
    MNPMStorage.log('INFO', 'lifecycle', '已将插件移至停用归档区: ' + addonid);
    return { ok: true, addonid: addonid, restartRequired: true };
  }

  function enableAddon(mainPath, addonid) {
    if (!validAddonId(addonid)) throw new Error('无效的插件 ID');
    var extRoot = MNPMNative.extensionRoot(mainPath);
    var src = findAddonFolderById(MNPMStorage.disabledDir(), addonid);
    if (!src || !MNPMNative.exists(src)) throw new Error('未在停用归档区找到该插件');
    var manifest = MNPMNative.readJSON(src + '/mnaddon.json') || {};
    replaceAddonDirectory(src, addonid, extRoot, '恢复启用插件');

    MNPMStorage.updateState(function (cur) {
      cur.pendingRestart[addonid] = {
        version: MNPMVersion.normalizeTag(manifest.version || ''),
        title: String(manifest.title || addonid),
        action: 'enable',
        at: Date.now()
      };
      return cur;
    });
    return { ok: true, addonid: addonid, restartRequired: true };
  }

  function uninstallAddon(mainPath, addonid) {
    if (!validAddonId(addonid)) throw new Error('无效的插件 ID');
    if (addonid === MNPMNative.ADDON_ID) throw new Error('不能卸载正在运行中的插件市场自身');
    var extRoot = MNPMNative.extensionRoot(mainPath);
    var installedPath = findAddonFolderById(extRoot, addonid);
    var disabledPath = findAddonFolderById(MNPMStorage.disabledDir(), addonid);
    var target = installedPath || disabledPath || '';
    if (!target) throw new Error('未找到待卸载的插件目录');

    var manifest = MNPMNative.readJSON(target + '/mnaddon.json') || {};
    var addonBackupRoot = MNPMStorage.backupsDir() + '/' + addonid;
    MNPMNative.ensureDir(addonBackupRoot);
    var oldVer = MNPMVersion.normalizeTag(manifest.version || '0').replace(/[^a-zA-Z0-9._-]/g, '_');
    var backupDst = addonBackupRoot + '/' + Date.now() + '_uninstall_v' + oldVer;
    if (!MNPMNative.moveItem(target, backupDst)) throw new Error('卸载移动目录失败');
    pruneBackups(addonid, 2);

    MNPMStorage.updateState(function (cur) {
      cur.pendingRestart[addonid] = {
        version: MNPMVersion.normalizeTag(manifest.version || ''),
        title: String(manifest.title || addonid),
        action: 'uninstall',
        at: Date.now()
      };
      return cur;
    });
    MNPMStorage.log('INFO', 'lifecycle', '已卸载插件并留存备份: ' + addonid);
    return { ok: true, addonid: addonid, restartRequired: true };
  }

  function restoreBackup(mainPath, addonid, backupName) {
    if (!validAddonId(addonid) || !backupName || backupName.indexOf('/') >= 0 || backupName.indexOf('..') >= 0) {
      throw new Error('无效的备份参数');
    }
    var extRoot = MNPMNative.extensionRoot(mainPath);
    var backupPath = MNPMStorage.backupsDir() + '/' + addonid + '/' + backupName;
    if (!MNPMNative.exists(backupPath + '/mnaddon.json')) throw new Error('未找到指定备份版本');
    var workCopy = MNPMNative.tempDir() + '/restore_' + Date.now();
    MNPMNative.ensureDir(workCopy);
    var staged = workCopy + '/' + addonid;
    if (!MNPMNative.fileManager().copyItemAtPathToPath(backupPath, staged)) {
      throw new Error('复制备份目录失败');
    }
    var manifest = MNPMNative.readJSON(staged + '/mnaddon.json') || {};
    replaceAddonDirectory(staged, addonid, extRoot, '从本地备份回滚');
    MNPMNative.trashItem(workCopy, 'restore_work');

    MNPMStorage.updateState(function (cur) {
      cur.pendingRestart[addonid] = {
        version: MNPMVersion.normalizeTag(manifest.version || ''),
        title: String(manifest.title || addonid),
        action: 'rollback',
        at: Date.now()
      };
      return cur;
    });
    return { ok: true, addonid: addonid, version: MNPMVersion.normalizeTag(manifest.version || ''), restartRequired: true };
  }

  function cleanupTempAndResiduals() {
    var root = MNPMNative.tempDir();
    if (!MNPMNative.exists(root)) return { moved: 0 };
    var entries = MNPMNative.listDir(root);
    var count = 0;
    for (var i = 0; i < entries.length; i++) {
      var name = entries[i];
      if (name === 'trash') continue;
      if (MNPMNative.trashItem(root + '/' + name, 'cleanup')) count += 1;
    }
    return { moved: count };
  }

  return {
    scanAll: scanAll,
    listBackups: listBackups,
    installFromUrl: installFromUrl,
    disableAddon: disableAddon,
    enableAddon: enableAddon,
    uninstallAddon: uninstallAddon,
    restoreBackup: restoreBackup,
    cleanupTempAndResiduals: cleanupTempAndResiduals
  };
})();
