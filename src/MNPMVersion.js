// 版本比较、GitHub 仓库地址规范化、附件选择与兼容性判定。
var MNPMVersion = (function () {
  function normalizeTag(raw) {
    return String(raw || '').trim().replace(/^refs\/tags\//i, '').replace(/^v(?=\d)/i, '');
  }

  function parseParts(raw) {
    var text = normalizeTag(raw);
    if (!text) return { core: [], pre: [] };
    // 将 0.0.7.alpha0925 与 1.2.0-beta.1 统一拆分为主版本数字段和预发布段。
    var dashIdx = text.indexOf('-');
    var mainPart = dashIdx >= 0 ? text.slice(0, dashIdx) : text;
    var prePart = dashIdx >= 0 ? text.slice(dashIdx + 1) : '';
    var rawSegs = mainPart.split('.');
    var core = [];
    var pre = [];
    for (var i = 0; i < rawSegs.length; i++) {
      var seg = rawSegs[i].trim();
      if (!seg) continue;
      if (/^\d+$/.test(seg) && pre.length === 0) {
        core.push(parseInt(seg, 10));
      } else {
        pre.push(seg);
      }
    }
    if (prePart) {
      var extra = prePart.split('.');
      for (var j = 0; j < extra.length; j++) {
        if (extra[j].trim()) pre.push(extra[j].trim());
      }
    }
    return { core: core, pre: pre };
  }

  function parsePreToken(token) {
    var m = /^([a-zA-Z]+)(\d+)$/.exec(token);
    if (m) return { str: m[1].toLowerCase(), num: parseInt(m[2], 10), isNum: false };
    if (/^\d+$/.test(token)) return { str: '', num: parseInt(token, 10), isNum: true };
    return { str: token.toLowerCase(), num: -1, isNum: false };
  }

  function compareVersions(a, b) {
    var pa = parseParts(a);
    var pb = parseParts(b);
    var maxCore = Math.max(pa.core.length, pb.core.length);
    for (var i = 0; i < maxCore; i++) {
      var va = i < pa.core.length ? pa.core[i] : 0;
      var vb = i < pb.core.length ? pb.core[i] : 0;
      if (va !== vb) return va > vb ? 1 : -1;
    }
    // 均无预发布后缀时相等；有预发布后缀小于正式版。
    if (pa.pre.length === 0 && pb.pre.length === 0) return 0;
    if (pa.pre.length === 0) return 1;
    if (pb.pre.length === 0) return -1;

    var maxPre = Math.max(pa.pre.length, pb.pre.length);
    for (var k = 0; k < maxPre; k++) {
      if (k >= pa.pre.length) return -1;
      if (k >= pb.pre.length) return 1;
      var ta = parsePreToken(pa.pre[k]);
      var tb = parsePreToken(pb.pre[k]);
      if (ta.isNum && tb.isNum) {
        if (ta.num !== tb.num) return ta.num > tb.num ? 1 : -1;
      } else if (ta.isNum !== tb.isNum) {
        return ta.isNum ? -1 : 1;
      } else {
        if (ta.str !== tb.str) return ta.str > tb.str ? 1 : -1;
        if (ta.num !== tb.num) return ta.num > tb.num ? 1 : -1;
      }
    }
    return 0;
  }

  function checkAppCompatibility(minAppVersion, currentAppVersion) {
    var minText = normalizeTag(minAppVersion);
    var curText = normalizeTag(currentAppVersion);
    if (!minText || !curText) return { status: 'unknown', compatible: true, minVersion: minText, currentVersion: curText };
    var minParts = parseParts(minText);
    var curParts = parseParts(curText);
    if (!minParts.core.length || !curParts.core.length) {
      return { status: 'unknown', compatible: true, minVersion: minText, currentVersion: curText };
    }
    var cmp = compareVersions(curText, minText);
    return {
      status: cmp >= 0 ? 'compatible' : 'incompatible',
      compatible: cmp >= 0,
      minVersion: minText,
      currentVersion: curText
    };
  }

  function parseGitHubRepo(input) {
    var raw = String(input || '').trim();
    if (!raw) return null;
    raw = raw.replace(/^git\+/, '');
    var ssh = /^git@github\.com:([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/i.exec(raw);
    if (ssh) {
      return { owner: ssh[1], repo: ssh[2], fullName: ssh[1] + '/' + ssh[2] };
    }
    var urlMatch = /^https?:\/\/(?:www\.)?github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?(?:\/.*)?$/i.exec(raw);
    if (urlMatch) {
      var repoName = urlMatch[2].replace(/\.git$/i, '');
      return { owner: urlMatch[1], repo: repoName, fullName: urlMatch[1] + '/' + repoName };
    }
    var shortMatch = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/.exec(raw);
    if (shortMatch) {
      var shortRepo = shortMatch[2].replace(/\.git$/i, '');
      if (shortMatch[1] !== '.' && shortMatch[1] !== '..' && shortRepo !== '.' && shortRepo !== '..') {
        return { owner: shortMatch[1], repo: shortRepo, fullName: shortMatch[1] + '/' + shortRepo };
      }
    }
    return null;
  }

  function isTestAssetName(name) {
    return /(?:^|[\s._-])test(?:[\s._-]|\.mnaddon$)/i.test(String(name || ''));
  }

  function selectReleaseAsset(assets, preference) {
    var list = Array.isArray(assets) ? assets.filter(function (a) {
      return a && typeof a.name === 'string' && /\.mnaddon$/i.test(a.name) && a.downloadUrl;
    }) : [];
    if (list.length === 0) return null;
    var pref = String(preference || 'auto').trim();
    if (pref && pref !== 'auto' && pref !== 'test') {
      for (var i = 0; i < list.length; i++) {
        if (list[i].name === pref) return list[i];
      }
    }
    if (pref === 'test') {
      var testOnes = list.filter(function (a) { return isTestAssetName(a.name); });
      if (testOnes.length > 0) return testOnes[0];
    } else {
      var prodOnes = list.filter(function (a) { return !isTestAssetName(a.name); });
      if (prodOnes.length > 0) return prodOnes[0];
    }
    return list[0];
  }

  function isPrereleaseVersion(tagOrName, explicitFlag) {
    if (explicitFlag) return true;
    var parts = parseParts(tagOrName);
    return parts.pre.length > 0;
  }

  // 参考 Obsidian versions.json 机制：若最新版高于当前 MN 版本，则向下查找兼容的最高发布版本。
  function resolveTargetRelease(releases, options) {
    var opts = options || {};
    var includePre = Boolean(opts.includePrerelease);
    var versionsMap = opts.versionsMap || {};
    var currentAppVersion = opts.appVersion || '';
    var assetPref = opts.assetPreference || 'auto';

    var candidates = (Array.isArray(releases) ? releases : []).filter(function (r) {
      if (!r || r.draft) return false;
      var ver = normalizeTag(r.version || r.tagName);
      if (!ver) return false;
      if (!includePre && isPrereleaseVersion(ver, r.prerelease)) return false;
      return Boolean(selectReleaseAsset(r.assets, assetPref));
    }).slice();

    if (candidates.length === 0) return { release: null, compatibility: { status: 'unknown', compatible: true }, fallbackUsed: false };

    candidates.sort(function (a, b) {
      return compareVersions(b.version || b.tagName, a.version || a.tagName);
    });

    var newest = candidates[0];
    for (var i = 0; i < candidates.length; i++) {
      var rel = candidates[i];
      var verKey = normalizeTag(rel.version || rel.tagName);
      var requiredMin = versionsMap[verKey] || versionsMap['v' + verKey] || rel.minAppVersion || '';
      var compat = checkAppCompatibility(requiredMin, currentAppVersion);
      if (compat.compatible) {
        return {
          release: rel,
          compatibility: compat,
          fallbackUsed: i > 0,
          latestOverall: newest
        };
      }
    }

    var newestVer = normalizeTag(newest.version || newest.tagName);
    var newestMin = versionsMap[newestVer] || versionsMap['v' + newestVer] || newest.minAppVersion || '';
    return {
      release: newest,
      compatibility: checkAppCompatibility(newestMin, currentAppVersion),
      fallbackUsed: false,
      latestOverall: newest
    };
  }

  return {
    normalizeTag: normalizeTag,
    parseParts: parseParts,
    compareVersions: compareVersions,
    checkAppCompatibility: checkAppCompatibility,
    parseGitHubRepo: parseGitHubRepo,
    isTestAssetName: isTestAssetName,
    selectReleaseAsset: selectReleaseAsset,
    isPrereleaseVersion: isPrereleaseVersion,
    resolveTargetRelease: resolveTargetRelease
  };
})();
