// 基于原生 NSURLConnection 的 GitHub 网络访问、多线路容错与响应完整性校验。
var MNPMNetwork = (function () {
  var FALLBACK_PROXIES = [
    'https://ghfast.top/',
    'https://gh-proxy.com/'
  ];

  function isPrivateHost(host) {
    var h = String(host || '').toLowerCase().replace(/^\[|\]$/g, '');
    if (!h) return true;
    if (h === 'localhost' || h === '::1' || h === '0.0.0.0' || /\.local$/i.test(h)) return true;
    if (/^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h)) return true;
    var m172 = /^172\.(\d+)\./.exec(h);
    if (m172 && Number(m172[1]) >= 16 && Number(m172[1]) <= 31) return true;
    if (/^169\.254\./.test(h) || /^fc00:/i.test(h) || /^fe80:/i.test(h)) return true;
    return false;
  }

  function validateProxyPrefix(prefix) {
    var clean = String(prefix || '').trim();
    if (!clean) return { ok: true, value: '' };
    var match = /^https:\/\/([^/:]+)(?::\d+)?(\/.*)?$/i.exec(clean);
    if (!match) return { ok: false, error: '自定义代理必须以 https:// 开头' };
    if (isPrivateHost(match[1])) return { ok: false, error: '出于安全限制，不允许使用本机或内网代理地址' };
    return { ok: true, value: clean.endsWith('/') ? clean : clean + '/' };
  }

  function applyProxyPrefix(prefix, targetUrl) {
    var check = validateProxyPrefix(prefix);
    if (!check.ok || !check.value) return targetUrl;
    return check.value + targetUrl;
  }

  function isGitHubDownloadOrRaw(url) {
    return /^https:\/\/(?:github\.com|raw\.githubusercontent\.com|objects\.githubusercontent\.com)\//i.test(String(url || ''));
  }

  function buildCandidateRoutes(url, settings, options) {
    var opts = options || {};
    var st = settings || {};
    var hasToken = Boolean(st.githubToken && opts.allowAuth !== false);
    // 带 Token 的请求以及 api.github.com 请求始终直连，避免把 Bearer 凭据泄露给第三方代理。
    if (hasToken || /^https:\/\/api\.github\.com\//i.test(url) || !isGitHubDownloadOrRaw(url)) {
      return [{ id: 'direct', url: url }];
    }

    var mode = st.proxyMode || 'auto';
    if (mode === 'direct') return [{ id: 'direct', url: url }];

    var candidates = [];
    var seen = {};
    function pushRoute(id, candidateUrl) {
      if (!candidateUrl || seen[candidateUrl]) return;
      seen[candidateUrl] = true;
      candidates.push({ id: id, url: candidateUrl });
    }

    var customCheck = validateProxyPrefix(st.customProxyPrefix);
    var customUrl = customCheck.ok && customCheck.value ? applyProxyPrefix(customCheck.value, url) : '';

    if (mode === 'custom') {
      if (customUrl) pushRoute('custom', customUrl);
      pushRoute('direct', url);
      return candidates;
    }

    // auto 模式：先试上次成功线路，再直连与内置 HTTPS 镜像兜底。
    var all = [];
    if (customUrl) all.push({ id: 'custom', url: customUrl });
    all.push({ id: 'direct', url: url });
    FALLBACK_PROXIES.forEach(function (prefix, index) {
      all.push({ id: 'mirror-' + index, url: prefix + url });
    });

    var last = st.lastWorkingRoute;
    all.sort(function (a, b) {
      if (a.id === last && b.id !== last) return -1;
      if (b.id === last && a.id !== last) return 1;
      return 0;
    });
    all.forEach(function (item) { pushRoute(item.id, item.url); });
    return candidates;
  }

  function normalizeHeaders(response) {
    var raw = MNPMNative.value(response, 'allHeaderFields') || {};
    var out = {};
    Object.keys(raw).forEach(function (k) {
      out[String(k).toLowerCase()] = String(raw[k]);
    });
    return out;
  }

  function sendRaw(url, options) {
    var opts = options || {};
    if (typeof NSURL === 'undefined' || typeof NSMutableURLRequest === 'undefined' ||
        typeof NSOperationQueue === 'undefined' || typeof NSURLConnection === 'undefined' ||
        typeof NSURLConnection.sendAsynchronousRequestQueueCompletionHandler !== 'function') {
      return Promise.reject(new Error('当前 MarginNote 环境缺少原生网络接口'));
    }

    var nsurl = NSURL.URLWithString(url);
    if (MNPMNative.isNil(nsurl)) return Promise.reject(new Error('无效的网络地址：' + url));
    var req = NSMutableURLRequest.requestWithURL(nsurl);
    req.setHTTPMethod(opts.method || 'GET');
    var timeoutSec = Number(opts.timeoutSeconds) || 20;
    req.setTimeoutInterval(timeoutSec);

    var headers = Object.assign({
      'User-Agent': 'MN-Plugin-Market/1.0.0 MarginNote',
      'Cache-Control': 'no-cache'
    }, opts.headers || {});
    if (typeof req.setAllHTTPHeaderFields === 'function') {
      req.setAllHTTPHeaderFields(headers);
    } else if (typeof req.setValueForHTTPHeaderField === 'function') {
      Object.keys(headers).forEach(function (key) {
        req.setValueForHTTPHeaderField(String(headers[key]), key);
      });
    }

    return new Promise(function (resolve, reject) {
      var settled = false;
      var timer = NSTimer.scheduledTimerWithTimeInterval(timeoutSec + 3, false, function () {
        if (settled) return;
        settled = true;
        var err = new Error('网络请求超时（' + timeoutSec + 's）');
        err.isTimeout = true;
        reject(err);
      });

      NSURLConnection.sendAsynchronousRequestQueueCompletionHandler(req, NSOperationQueue.mainQueue(), function (response, data, error) {
        if (settled) return;
        settled = true;
        if (timer) timer.invalidate();

        if (!MNPMNative.isNil(error)) {
          var desc = MNPMNative.value(error, 'localizedDescription') || String(error);
          var netErr = new Error('网络连接失败：' + desc);
          netErr.isNetworkError = true;
          reject(netErr);
          return;
        }

        var status = Number(MNPMNative.value(response, 'statusCode')) || 0;
        var respHeaders = normalizeHeaders(response);
        resolve({ status: status, headers: respHeaders, data: MNPMNative.isNil(data) ? null : data, url: url });
      });
    });
  }

  function isHtmlResponse(headers, textOrPrefix) {
    var ct = String((headers && headers['content-type']) || '').toLowerCase();
    if (ct.indexOf('text/html') >= 0) return true;
    var trimmed = String(textOrPrefix || '').trim().slice(0, 80).toLowerCase();
    return trimmed.indexOf('<!doctype html') === 0 || trimmed.indexOf('<html') === 0;
  }

  function extractRateLimit(headers) {
    if (!headers) return null;
    var remaining = headers['x-ratelimit-remaining'];
    var limit = headers['x-ratelimit-limit'];
    var reset = headers['x-ratelimit-reset'];
    if (remaining === undefined && limit === undefined) return null;
    return {
      remaining: remaining !== undefined ? Number(remaining) : null,
      limit: limit !== undefined ? Number(limit) : null,
      resetAt: reset !== undefined ? Number(reset) * 1000 : null
    };
  }

  async function requestJSON(url, options) {
    var opts = options || {};
    var settings = opts.settings || {};
    var headers = Object.assign({ 'Accept': 'application/vnd.github+json' }, opts.headers || {});
    if (settings.githubToken && opts.allowAuth !== false && /^https:\/\/api\.github\.com\//i.test(url)) {
      headers['Authorization'] = 'Bearer ' + settings.githubToken;
    }
    if (opts.etag) headers['If-None-Match'] = opts.etag;

    var routes = buildCandidateRoutes(url, settings, opts);
    var lastErr = null;
    for (var i = 0; i < routes.length; i++) {
      var route = routes[i];
      try {
        var res = await sendRaw(route.url, { headers: headers, timeoutSeconds: opts.timeoutSeconds || 18 });
        var rate = extractRateLimit(res.headers);
        if (res.status === 304) {
          return { notModified: true, status: 304, etag: res.headers.etag || opts.etag || '', rateLimit: rate, routeId: route.id };
        }
        if (res.status === 403 || res.status === 429) {
          var rlHint = rate && rate.remaining === 0 ? 'GitHub API 请求配额已耗尽，请在设置中填写 GitHub Token 提升至 5000 次/小时' : 'HTTP ' + res.status;
          var authErr = new Error(rlHint);
          authErr.status = res.status;
          authErr.rateLimit = rate;
          throw authErr;
        }
        if (res.status === 404) {
          var notFoundErr = new Error('未找到目标资源（HTTP 404）');
          notFoundErr.status = 404;
          throw notFoundErr;
        }
        if (res.status < 200 || res.status >= 300) {
          var httpErr = new Error('请求失败（HTTP ' + res.status + '）');
          httpErr.status = res.status;
          throw httpErr;
        }
        if (!res.data) throw new Error('服务器返回空响应');
        var rawText = MNPMNative.dataToString(res.data);
        if (isHtmlResponse(res.headers, rawText)) {
          throw new Error('接口返回了 HTML 页面而非 JSON（可能是代理线路失效）');
        }
        var json = null;
        try {
          json = NSJSONSerialization.JSONObjectWithDataOptions(res.data, 0);
        } catch (_) {
          json = null;
        }
        if (MNPMNative.isNil(json) || typeof json !== 'object') {
          throw new Error('JSON 数据解析失败');
        }
        return {
          notModified: false,
          status: res.status,
          etag: res.headers.etag || '',
          rateLimit: rate,
          data: json,
          routeId: route.id
        };
      } catch (err) {
        lastErr = err;
        // 404 与明确配额耗尽无需继续切换镜像重试。
        if (err && (err.status === 404 || (err.rateLimit && err.rateLimit.remaining === 0))) break;
      }
    }
    throw lastErr || new Error('网络请求失败');
  }

  async function requestText(url, options) {
    var opts = options || {};
    var settings = opts.settings || {};
    var routes = buildCandidateRoutes(url, settings, opts);
    var lastErr = null;
    for (var i = 0; i < routes.length; i++) {
      var route = routes[i];
      try {
        var res = await sendRaw(route.url, { headers: opts.headers || {}, timeoutSeconds: opts.timeoutSeconds || 18 });
        if (res.status === 404) {
          var nf = new Error('文件不存在（404）');
          nf.status = 404;
          throw nf;
        }
        if (res.status < 200 || res.status >= 300 || !res.data) {
          throw new Error('获取文本失败（HTTP ' + res.status + '）');
        }
        var text = MNPMNative.dataToString(res.data);
        if (isHtmlResponse(res.headers, text) && !/\.html?$/i.test(url)) {
          throw new Error('返回内容为 HTML 错误页');
        }
        return { text: text, routeId: route.id };
      } catch (err) {
        lastErr = err;
        if (err && err.status === 404) break;
      }
    }
    throw lastErr || new Error('文本请求失败');
  }

  function isValidZipData(data) {
    if (!data) return false;
    var len = Number(MNPMNative.value(data, 'length')) || 0;
    if (len < 22) return false;
    var b64 = typeof data.base64Encoding === 'function' ? String(data.base64Encoding()) : '';
    // ZIP 文件头 0x50 0x4B ("PK") 的 Base64 前缀恒为 "UEs"。
    return b64.slice(0, 3) === 'UEs';
  }

  async function downloadAddonData(url, options) {
    var opts = options || {};
    var settings = opts.settings || {};
    var routes = buildCandidateRoutes(url, settings, opts);
    var lastErr = null;
    for (var i = 0; i < routes.length; i++) {
      var route = routes[i];
      try {
        var headers = Object.assign({ 'Accept': 'application/octet-stream' }, opts.headers || {});
        if (settings.githubToken && route.id === 'direct' && /^https:\/\/api\.github\.com\//i.test(route.url)) {
          headers['Authorization'] = 'Bearer ' + settings.githubToken;
        }
        var res = await sendRaw(route.url, { headers: headers, timeoutSeconds: opts.timeoutSeconds || 60 });
        if (res.status < 200 || res.status >= 300 || !res.data) {
          throw new Error('下载失败（HTTP ' + res.status + '）');
        }
        if (!isValidZipData(res.data)) {
          var sample = MNPMNative.dataToString(res.data).slice(0, 80);
          if (isHtmlResponse(res.headers, sample)) {
            throw new Error('下载线路返回了网页而非 .mnaddon 文件，已自动拒收');
          }
          throw new Error('下载内容不是有效的 .mnaddon 压缩包');
        }
        return {
          data: res.data,
          size: Number(MNPMNative.value(res.data, 'length')) || 0,
          routeId: route.id
        };
      } catch (err) {
        lastErr = err;
        MNPMStorage.log('WARN', 'network', '下载线路尝试失败: ' + route.id, String(err.message || err));
      }
    }
    throw lastErr || new Error('安装包下载失败');
  }

  return {
    FALLBACK_PROXIES: FALLBACK_PROXIES,
    validateProxyPrefix: validateProxyPrefix,
    buildCandidateRoutes: buildCandidateRoutes,
    isValidZipData: isValidZipData,
    requestJSON: requestJSON,
    requestText: requestText,
    downloadAddonData: downloadAddonData
  };
})();
