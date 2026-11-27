// MarginNote 插件市场原生基础工具与文件系统封装。
var MNPMNative = (function () {
  var ADDON_ID = 'cn.marginnote.mn-plugin-market';
  var PREF_PREFIX = ADDON_ID + '.';

  function isNil(value) {
    if (value === undefined || value === null) return true;
    if (typeof NSNull !== 'undefined') {
      try { if (typeof NSNull.null === 'function' && value === NSNull.null()) return true; } catch (_) {}
      try { if (value instanceof NSNull) return true; } catch (_) {}
    }
    return false;
  }

  function value(object, key) {
    if (isNil(object)) return undefined;
    var item = object[key];
    if (item === undefined && typeof object.objectForKey === 'function') item = object.objectForKey(key);
    return typeof item === 'function' ? item.call(object) : item;
  }

  function items(list) {
    if (isNil(list)) return [];
    if (Array.isArray(list)) return list.slice();
    var count = Number(value(list, 'count'));
    if (!Number.isSafeInteger(count) || count < 0 || count > 20000 || typeof list.objectAtIndex !== 'function') {
      return [];
    }
    var result = [];
    for (var i = 0; i < count; i++) result.push(list.objectAtIndex(i));
    return result;
  }

  function app() {
    if (typeof Application === 'undefined' || typeof Application.sharedInstance !== 'function') {
      throw new Error('当前环境缺少 MarginNote 原生应用接口');
    }
    return Application.sharedInstance();
  }

  function fileManager() {
    if (typeof NSFileManager === 'undefined' || typeof NSFileManager.defaultManager !== 'function') {
      throw new Error('当前环境缺少 NSFileManager 文件接口');
    }
    return NSFileManager.defaultManager();
  }

  function study(controller) {
    var win = controller && controller.addon ? controller.addon.window : (controller && controller.window ? controller.window : app().focusWindow);
    return app().studyController(win);
  }

  function hud(controllerOrWindow, message, duration) {
    try {
      var win = controllerOrWindow && controllerOrWindow.addon ? controllerOrWindow.addon.window : controllerOrWindow;
      if (!win) win = app().focusWindow;
      app().showHUD(String(message || ''), win, duration || 2.5);
    } catch (_) {}
  }

  function appVersion() {
    try {
      var a = app();
      return String(value(a, 'appVersion') || '');
    } catch (_) {
      return '';
    }
  }

  function osTypeName() {
    try {
      var t = Number(value(app(), 'osType'));
      if (t === 0) return 'iPadOS';
      if (t === 1) return 'iPhoneOS';
      if (t === 2) return 'macOS';
      return 'unknown';
    } catch (_) {
      return 'unknown';
    }
  }

  function preference(key, fallback) {
    if (typeof NSUserDefaults === 'undefined') return fallback;
    var result = NSUserDefaults.standardUserDefaults().objectForKey(PREF_PREFIX + key);
    return isNil(result) ? fallback : result;
  }

  function savePreference(key, val) {
    if (typeof NSUserDefaults === 'undefined') throw new Error('当前环境缺少 NSUserDefaults 接口');
    if (typeof val !== 'string' && typeof val !== 'boolean' && !(typeof val === 'number' && Number.isFinite(val))) {
      throw new Error('无效的配置值');
    }
    NSUserDefaults.standardUserDefaults().setObjectForKey(val, PREF_PREFIX + key);
  }

  function extensionRoot(mainPath) {
    var clean = String(mainPath || '').replace(/\/+$/, '');
    if (!clean) return '';
    var idx = clean.lastIndexOf('/');
    return idx > 0 ? clean.slice(0, idx) : '';
  }

  function dataDir() {
    var doc = String(value(app(), 'documentPath') || '').replace(/\/+$/, '');
    if (!doc) throw new Error('无法获取 MarginNote 文档目录');
    return doc + '/' + ADDON_ID;
  }

  function tempDir() {
    var tmp = String(value(app(), 'tempPath') || value(app(), 'cachePath') || '').replace(/\/+$/, '');
    if (!tmp) throw new Error('无法获取 MarginNote 临时目录');
    return tmp + '/' + ADDON_ID;
  }

  function exists(path) {
    return Boolean(path && fileManager().fileExistsAtPath(path));
  }

  function isDirectory(path) {
    if (!exists(path)) return false;
    var fm = fileManager();
    if (typeof fm.isDirectoryAtPath === 'function') return Boolean(fm.isDirectoryAtPath(path));
    var attrs = fm.attributesOfItemAtPath(path);
    return value(attrs, 'NSFileType') === 'NSFileTypeDirectory';
  }

  function ensureDir(path) {
    var fm = fileManager();
    if (exists(path)) return true;
    return Boolean(fm.createDirectoryAtPathWithIntermediateDirectoriesAttributes(path, true, null));
  }

  function listDir(path) {
    if (!exists(path)) return [];
    var raw = fileManager().contentsOfDirectoryAtPath(path);
    return items(raw).map(function (name) { return String(name); }).filter(function (name) {
      return name && name !== '.DS_Store' && name !== '__MACOSX';
    });
  }

  function dirStats(path) {
    var fm = fileManager();
    if (!exists(path)) return { size: 0, fileCount: 0 };
    if (!isDirectory(path)) {
      var single = fm.attributesOfItemAtPath(path);
      return { size: Number(value(single, 'NSFileSize') || 0), fileCount: 1 };
    }
    var subs = typeof fm.subpathsOfDirectoryAtPath === 'function'
      ? items(fm.subpathsOfDirectoryAtPath(path))
      : (typeof fm.subpathsAtPath === 'function' ? items(fm.subpathsAtPath(path)) : []);
    var total = 0;
    var count = 0;
    for (var i = 0; i < subs.length; i++) {
      var rel = String(subs[i] || '');
      if (!rel || /(^|\/)\.DS_Store$/.test(rel)) continue;
      var full = path + '/' + rel;
      if (!isDirectory(full)) {
        var attrs = fm.attributesOfItemAtPath(full);
        total += Number(value(attrs, 'NSFileSize') || 0);
        count += 1;
      }
    }
    return { size: total, fileCount: count };
  }

  function readData(path) {
    if (!exists(path)) return null;
    return fileManager().contentsAtPath(path);
  }

  function dataToString(data) {
    if (isNil(data)) return '';
    if (typeof data === 'string') return data;
    if (typeof NSString !== 'undefined' && typeof NSString.stringWithContentsOfData === 'function') {
      var text = NSString.stringWithContentsOfData(data);
      return isNil(text) ? '' : String(text);
    }
    return '';
  }

  function stringToData(text) {
    if (typeof NSData === 'undefined' || typeof NSData.dataWithStringEncoding !== 'function') {
      throw new Error('当前环境缺少 NSData 编码接口');
    }
    var data = NSData.dataWithStringEncoding(String(text || ''), 4);
    if (isNil(data)) throw new Error('文本编码为 NSData 失败');
    return data;
  }

  function readText(path) {
    var data = readData(path);
    return data ? dataToString(data) : '';
  }

  function writeText(path, text) {
    var idx = path.lastIndexOf('/');
    if (idx > 0 && !ensureDir(path.slice(0, idx))) return false;
    var data = stringToData(text);
    return Boolean(data.writeToFileAtomically(path, true));
  }

  function readJSON(path) {
    var data = readData(path);
    if (!data) return null;
    try {
      var obj = NSJSONSerialization.JSONObjectWithDataOptions(data, 0);
      return isNil(obj) ? null : obj;
    } catch (_) {
      return null;
    }
  }

  function writeJSON(path, obj) {
    var idx = path.lastIndexOf('/');
    if (idx > 0 && !ensureDir(path.slice(0, idx))) return false;
    var data = NSJSONSerialization.dataWithJSONObjectOptions(obj, 0);
    if (isNil(data) || typeof data.writeToFileAtomically !== 'function') return false;
    return Boolean(data.writeToFileAtomically(path, true));
  }

  function moveItem(src, dst) {
    if (!exists(src) || exists(dst)) return false;
    var idx = dst.lastIndexOf('/');
    if (idx > 0 && !ensureDir(dst.slice(0, idx))) return false;
    return Boolean(fileManager().moveItemAtPathToPath(src, dst));
  }

  function trashItem(path, label) {
    if (!exists(path)) return true;
    var root = tempDir() + '/trash';
    ensureDir(root);
    var base = String(path).split('/').pop() || 'item';
    var dst = root + '/' + (label ? label + '_' : '') + base + '_' + Date.now() + '_' + Math.floor(Math.random() * 10000);
    return moveItem(path, dst);
  }

  function script(val) {
    return JSON.stringify(val).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  }

  function token() {
    return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2) + '-' + Math.random().toString(36).slice(2);
  }

  function evaluate(view, code, seconds) {
    return new Promise(function (resolve, reject) {
      var settled = false;
      var timer = null;
      function finish(val, err) {
        if (settled) return;
        settled = true;
        if (timer) timer.invalidate();
        if (err) reject(err);
        else resolve(val);
      }
      try {
        if (!view || typeof view.evaluateJavaScript !== 'function') throw new Error('WebView 暂时不可用');
        timer = NSTimer.scheduledTimerWithTimeInterval(seconds || 8, false, function () {
          finish(null, new Error('页面响应超时，请稍后重试'));
        });
        view.evaluateJavaScript(code, function (res) { finish(res); });
      } catch (err) {
        finish(null, err);
      }
    });
  }

  function delay(seconds) {
    return new Promise(function (resolve) {
      NSTimer.scheduledTimerWithTimeInterval(seconds, false, resolve);
    });
  }

  function address(request) {
    return String(value(value(request, 'URL'), 'absoluteString') || '');
  }

  function openExternalURL(url) {
    var clean = String(url || '').trim();
    if (!/^https?:\/\/[^\s]+$/i.test(clean)) return false;
    if (typeof NSURL === 'undefined' || typeof NSURL.URLWithString !== 'function') return false;
    var nsurl = NSURL.URLWithString(clean);
    if (isNil(nsurl)) return false;
    app().openURL(nsurl);
    return true;
  }

  return {
    ADDON_ID: ADDON_ID,
    isNil: isNil,
    value: value,
    items: items,
    app: app,
    fileManager: fileManager,
    study: study,
    hud: hud,
    appVersion: appVersion,
    osTypeName: osTypeName,
    preference: preference,
    savePreference: savePreference,
    extensionRoot: extensionRoot,
    dataDir: dataDir,
    tempDir: tempDir,
    exists: exists,
    isDirectory: isDirectory,
    ensureDir: ensureDir,
    listDir: listDir,
    dirStats: dirStats,
    readData: readData,
    dataToString: dataToString,
    stringToData: stringToData,
    readText: readText,
    writeText: writeText,
    readJSON: readJSON,
    writeJSON: writeJSON,
    moveItem: moveItem,
    trashItem: trashItem,
    script: script,
    token: token,
    evaluate: evaluate,
    delay: delay,
    address: address,
    openExternalURL: openExternalURL
  };
})();
