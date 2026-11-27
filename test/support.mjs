import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { zipSync, unzipSync } from 'fflate';

export function buildAddonBuffer(manifest, extraFiles = {}) {
  const entries = {
    'mnaddon.json': Buffer.from(JSON.stringify(manifest, null, 2)),
    'main.js': Buffer.from('JSB.newAddon = function () { return JSB.defineClass("Stub : JSExtension", {}); };')
  };
  for (const [name, content] of Object.entries(extraFiles)) {
    entries[name] = typeof content === 'string' ? Buffer.from(content) : Buffer.from(content);
  }
  return Buffer.from(zipSync(entries, { level: 6 }));
}

export function createMarketHarness({
  appVersion = '4.5.2',
  osType = 2,
  mainPath = '/ext/cn.marginnote.mn-plugin-market',
  files = new Map(),
  values = new Map(),
  networkHandler = null
} = {}) {
  const dirs = new Set(['/documents', '/temp', '/ext', mainPath]);
  const timers = [];
  const views = new Map();
  const hud = [];
  const opened = [];
  const requests = [];
  let failMoveDstPrefix = '';

  function normalizePath(p) {
    return String(p || '').replace(/\/+$/, '');
  }

  function ensureParentDirs(p) {
    const parts = normalizePath(p).split('/').filter(Boolean);
    let cur = '';
    for (let i = 0; i < parts.length - 1; i++) {
      cur += '/' + parts[i];
      dirs.add(cur);
    }
  }

  function hasDir(p) {
    const clean = normalizePath(p);
    if (dirs.has(clean)) return true;
    const prefix = clean + '/';
    for (const k of files.keys()) if (k.startsWith(prefix)) return true;
    for (const d of dirs) if (d.startsWith(prefix)) return true;
    return false;
  }

  function dataWrap(bytes) {
    const buffer = Buffer.from(bytes);
    return {
      buffer,
      length: () => buffer.length,
      base64Encoding: () => buffer.toString('base64'),
      writeToFileAtomically(targetPath) {
        const clean = normalizePath(targetPath);
        ensureParentDirs(clean);
        files.set(clean, buffer);
        return true;
      }
    };
  }

  class View {
    constructor(frame) {
      this.frame = frame;
      this.subviews = [];
      this.layer = {};
      this.gestures = [];
      this.userInteractionEnabled = true;
      this.titleLabel = {};
    }
    get bounds() { return { x: 0, y: 0, width: this.frame.width, height: this.frame.height }; }
    addSubview(view) { view.removeFromSuperview(); view.superview = this; this.subviews.push(view); }
    insertSubviewAboveSubview(view, sibling) {
      view.removeFromSuperview();
      view.superview = this;
      this.subviews.splice(this.subviews.indexOf(sibling) + 1, 0, view);
    }
    removeFromSuperview() {
      if (this.superview) this.superview.subviews = this.superview.subviews.filter(v => v !== this);
      this.superview = null;
    }
    addGestureRecognizer(g) { this.gestures.push(g); }
    setTitleForState(title) { this.title = title; }
    setTitleColorForState(color) { this.titleColor = color; }
    addTargetActionForControlEvents(target, selector, event) { this.target = target; this.selector = selector; this.event = event; }
  }

  class WebView extends View {
    constructor(frame) {
      super(frame);
      this.scrollView = new View(frame);
      this.scrollView.pinchGestureRecognizer = { enabled: true };
      this.scripts = [];
    }
    loadHTMLStringBaseURL(html) {
      this.loaded = { html };
    }
    evaluateJavaScript(code, cb) {
      this.scripts.push(code);
      if (cb) cb(true);
    }
    stopLoading() { this.stopped = true; }
  }

  const fm = {
    fileExistsAtPath(p) {
      const clean = normalizePath(p);
      return files.has(clean) || hasDir(clean);
    },
    isDirectoryAtPath(p) {
      const clean = normalizePath(p);
      return !files.has(clean) && hasDir(clean);
    },
    createDirectoryAtPathWithIntermediateDirectoriesAttributes(p) {
      const clean = normalizePath(p);
      ensureParentDirs(clean + '/x');
      dirs.add(clean);
      return true;
    },
    contentsOfDirectoryAtPath(p) {
      const clean = normalizePath(p);
      const prefix = clean + '/';
      const names = new Set();
      for (const k of files.keys()) {
        if (k.startsWith(prefix)) {
          const rest = k.slice(prefix.length);
          const first = rest.split('/')[0];
          if (first) names.add(first);
        }
      }
      for (const d of dirs) {
        if (d.startsWith(prefix)) {
          const rest = d.slice(prefix.length);
          const first = rest.split('/')[0];
          if (first) names.add(first);
        }
      }
      return Array.from(names);
    },
    subpathsOfDirectoryAtPath(p) {
      const clean = normalizePath(p);
      const prefix = clean + '/';
      const out = [];
      for (const k of files.keys()) if (k.startsWith(prefix)) out.push(k.slice(prefix.length));
      return out;
    },
    attributesOfItemAtPath(p) {
      const clean = normalizePath(p);
      const buf = files.get(clean);
      if (buf) return { NSFileSize: buf.length, NSFileType: 'NSFileTypeRegular' };
      if (hasDir(clean)) return { NSFileSize: 0, NSFileType: 'NSFileTypeDirectory' };
      return null;
    },
    contentsAtPath(p) {
      const clean = normalizePath(p);
      const buf = files.get(clean);
      return buf ? dataWrap(buf) : null;
    },
    moveItemAtPathToPath(src, dst) {
      const s = normalizePath(src);
      const d = normalizePath(dst);
      if (failMoveDstPrefix && d.startsWith(failMoveDstPrefix) && s.startsWith('/temp/')) return false;
      if (!fm.fileExistsAtPath(s) || fm.fileExistsAtPath(d)) return false;
      ensureParentDirs(d);
      if (files.has(s)) {
        files.set(d, files.get(s));
        files.delete(s);
        return true;
      }
      const prefix = s + '/';
      const toMove = [];
      for (const [k, v] of files.entries()) {
        if (k.startsWith(prefix)) toMove.push([k, v]);
      }
      for (const [k, v] of toMove) {
        files.set(d + '/' + k.slice(prefix.length), v);
        files.delete(k);
      }
      const moveDirs = [];
      for (const dir of dirs) {
        if (dir === s || dir.startsWith(prefix)) moveDirs.push(dir);
      }
      for (const dir of moveDirs) {
        dirs.delete(dir);
        dirs.add(dir === s ? d : d + '/' + dir.slice(prefix.length));
      }
      return true;
    },
    copyItemAtPathToPath(src, dst) {
      const s = normalizePath(src);
      const d = normalizePath(dst);
      if (!fm.fileExistsAtPath(s) || fm.fileExistsAtPath(d)) return false;
      ensureParentDirs(d);
      if (files.has(s)) {
        files.set(d, Buffer.from(files.get(s)));
        return true;
      }
      dirs.add(d);
      const prefix = s + '/';
      for (const [k, v] of files.entries()) {
        if (k.startsWith(prefix)) files.set(d + '/' + k.slice(prefix.length), Buffer.from(v));
      }
      return true;
    }
  };

  const context = vm.createContext({
    console,
    UIView: View,
    UIImageView: View,
    UIWebView: WebView,
    UIButton: View,
    UILabel: View,
    UIImage: { imageWithContentsOfFile: path => ({ path }) },
    UIColor: { clearColor: () => 'clear', whiteColor: () => 'white', darkGrayColor: () => 'darkGray', colorWithWhiteAlpha: (w, a) => ({ w, a }) },
    UIFont: { systemFontOfSize: size => ({ size }), boldSystemFontOfSize: size => ({ size, bold: true }) },
    UIPanGestureRecognizer: class { constructor(target, selector) { this.target = target; this.selector = selector; } },
    NSURL: { URLWithString: url => ({ absoluteString: url }) },
    NSMutableURLRequest: {
      requestWithURL(nsurl) {
        return {
          _url: nsurl.absoluteString,
          _method: 'GET',
          _timeout: 20,
          _headers: {},
          URL() { return { absoluteString: () => this._url }; },
          setHTTPMethod(m) { this._method = m; },
          setTimeoutInterval(t) { this._timeout = t; },
          setAllHTTPHeaderFields(h) { this._headers = Object.assign({}, h); },
          setValueForHTTPHeaderField(v, k) { this._headers[k] = v; }
        };
      }
    },
    NSOperationQueue: { mainQueue: () => ({}) },
    NSURLConnection: {
      sendAsynchronousRequestQueueCompletionHandler(req, _queue, cb) {
        requests.push({ url: req._url, method: req._method, headers: Object.assign({}, req._headers) });
        queueMicrotask(async () => {
          try {
            if (!networkHandler) {
              cb(null, null, { localizedDescription: () => 'Offline in test' });
              return;
            }
            const res = await networkHandler(req._url, req._headers);
            if (res && res.error) {
              cb(null, null, { localizedDescription: () => res.error });
              return;
            }
            const bodyBuf = res && res.body !== undefined
              ? (Buffer.isBuffer(res.body) ? res.body : Buffer.from(typeof res.body === 'string' ? res.body : JSON.stringify(res.body)))
              : Buffer.alloc(0);
            const respObj = {
              statusCode: () => (res && res.status) || 200,
              allHeaderFields: () => (res && res.headers) || {}
            };
            cb(respObj, bodyBuf.length ? dataWrap(bodyBuf) : null, null);
          } catch (err) {
            cb(null, null, { localizedDescription: () => String(err.message || err) });
          }
        });
      }
    },
    ZipArchive: {
      unzipFileAtPathToDestination(zipPath, destDir) {
        const buf = files.get(normalizePath(zipPath));
        if (!buf) return false;
        try {
          const entries = unzipSync(buf);
          dirs.add(normalizePath(destDir));
          for (const [name, content] of Object.entries(entries)) {
            if (name.endsWith('/')) continue;
            const outPath = normalizePath(destDir) + '/' + name.replace(/^\/+/, '');
            ensureParentDirs(outPath);
            files.set(outPath, Buffer.from(content));
          }
          return true;
        } catch {
          return false;
        }
      }
    },
    NSData: { dataWithStringEncoding: (str) => dataWrap(Buffer.from(String(str), 'utf8')) },
    NSString: { stringWithContentsOfData: data => data.buffer.toString('utf8') },
    NSJSONSerialization: {
      dataWithJSONObjectOptions: obj => dataWrap(Buffer.from(JSON.stringify(obj), 'utf8')),
      JSONObjectWithDataOptions: data => JSON.parse(data.buffer.toString('utf8'))
    },
    NSFileManager: { defaultManager: () => fm },
    NSUserDefaults: {
      standardUserDefaults: () => ({
        objectForKey: k => values.get(k),
        setObjectForKey: (v, k) => values.set(k, v)
      })
    },
    NSTimer: {
      scheduledTimerWithTimeInterval(seconds, repeat, cb) {
        const timer = {
          seconds,
          repeat,
          valid: true,
          invalidate() { this.valid = false; },
          fire() { if (this.valid) { if (!repeat) this.valid = false; cb(); } }
        };
        timers.push(timer);
        return timer;
      }
    },
    Application: {
      sharedInstance: () => ({
        appVersion,
        osType,
        documentPath: '/documents',
        tempPath: '/temp',
        focusWindow: 'main-win',
        studyController(win) {
          if (!views.has(win)) views.set(win, { view: new View({ x: 0, y: 0, width: 1024, height: 768 }), refreshCount: 0, refreshAddonCommands() { this.refreshCount += 1; } });
          return views.get(win);
        },
        showHUD(msg) { hud.push(String(msg)); },
        openURL(nsurl) { opened.push(nsurl.absoluteString); }
      })
    },
    JSB: {
      defineClass: (name, methods, statics) => ({
        name,
        methods,
        statics,
        new: () => ({ view: new View({ x: 0, y: 0, width: 760, height: 600 }), _methods: methods })
      })
    }
  });

  const modules = [
    'MNPMNative',
    'MNPMVersion',
    'MNPMStorage',
    'MNPMNetwork',
    'MNPMGitHub',
    'MNPMLocalAddons',
    'MNPMUpdater',
    'MNPMWindow',
    'MNPMPanel',
    'WebBridgeCommands',
    'MNPMAddon'
  ];
  for (const name of modules) {
    vm.runInContext(readFileSync('src/' + name + '.js', 'utf8'), context);
  }
  const addonClass = context.createMNMarketAddon(mainPath);

  function seedAddon(folderName, manifest, extraFiles = {}) {
    const base = '/ext/' + folderName;
    dirs.add(base);
    files.set(base + '/mnaddon.json', Buffer.from(JSON.stringify(manifest, null, 2)));
    for (const [k, v] of Object.entries(extraFiles)) {
      files.set(base + '/' + k, Buffer.from(v));
    }
  }

  return {
    context,
    addonClass,
    files,
    dirs,
    values,
    timers,
    views,
    hud,
    opened,
    requests,
    seedAddon,
    setFailMoveDstPrefix(prefix) { failMoveDstPrefix = prefix; }
  };
}
