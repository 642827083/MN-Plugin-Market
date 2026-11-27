import { MNBridge } from './lib/mnBridge.js';
import { renderSafeMarkdown } from './lib/markdown.js';

window.__MNPM_READY__ = false;

const TABS = ['installed', 'repos', 'catalog', 'settings'];
let activeTab = 'installed';
let installedFilter = 'all';
let installedGroupFilter = '';
let selectedCatalogTag = '';
let marketState = null;
let busyTask = false;
let modalContext = null;

const $ = id => document.getElementById(id);

function escapeHTML(str) {
  return String(str || '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[ch]);
}

function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n <= 0) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function showBanner(text, tone = 'info') {
  if (!$('mnpm-modal').hidden && !$('modal-footer').hidden) {
    $('modal-feedback').textContent = text || '';
    $('modal-feedback').dataset.tone = tone;
    return;
  }
  const banner = $('mnpm-banner');
  if (!banner) return;
  if (!text) {
    banner.hidden = true;
    banner.textContent = '';
    banner.removeAttribute('data-tone');
    return;
  }
  banner.textContent = text;
  banner.dataset.tone = tone;
  banner.hidden = false;
}

function openDialog({ title, message, inputValue = null, placeholder = '', danger = false }) {
  return new Promise(resolve => {
    const backdrop = $('mnpm-dialog');
    const input = $('dialog-input');
    const confirmBtn = $('dialog-confirm');
    const cancelBtn = $('dialog-cancel');
    $('dialog-title').textContent = title || '确认操作';
    $('dialog-message').textContent = message || '';
    if (inputValue !== null) {
      input.hidden = false;
      input.value = inputValue;
      input.placeholder = placeholder;
    } else {
      input.hidden = true;
      input.value = '';
    }
    confirmBtn.className = danger ? 'mnpm-btn mnpm-btn-danger' : 'mnpm-btn mnpm-btn-primary';
    backdrop.hidden = false;
    if (inputValue !== null) input.focus();

    const cleanup = result => {
      backdrop.hidden = true;
      confirmBtn.removeEventListener('click', onConfirm);
      cancelBtn.removeEventListener('click', onCancel);
      resolve(result);
    };
    const onConfirm = () => cleanup(inputValue !== null ? input.value : true);
    const onCancel = () => cleanup(null);
    confirmBtn.addEventListener('click', onConfirm);
    cancelBtn.addEventListener('click', onCancel);
  });
}

function selectTab(tab) {
  if (!TABS.includes(tab)) tab = 'installed';
  activeTab = tab;
  TABS.forEach(name => {
    const selected = name === tab;
    $('tab-' + name).setAttribute('aria-selected', String(selected));
    $('page-' + name).hidden = !selected;
  });
  $('mnpm-tab-slider').style.transform = `translate3d(${TABS.indexOf(tab) * 100}%,0,0)`;
}

function statusBadgeHTML(item) {
  if (item.status === 'pending_restart' || item.pendingRestart) {
    return `<span class="mnpm-badge mnpm-badge-warn">待重启生效</span>`;
  }
  if (item.localStatus === 'disabled' || item.status === 'disabled') {
    return `<span class="mnpm-badge">已停用</span>`;
  }
  if (item.status === 'update_available') {
    return `<span class="mnpm-badge mnpm-badge-update">可更新 v${escapeHTML(item.latestVersion)}</span>`;
  }
  if (item.status === 'incompatible') {
    const minV = item.compatibility && item.compatibility.minVersion ? item.compatibility.minVersion : '?';
    return `<span class="mnpm-badge mnpm-badge-danger">需 MN >= ${escapeHTML(minV)}</span>`;
  }
  if (item.status === 'source_only') {
    return `<span class="mnpm-badge mnpm-badge-warn">源码新版 v${escapeHTML(item.latestVersion)}（无 Release 包）</span>`;
  }
  if (item.localStatus === 'installed') {
    return `<span class="mnpm-badge mnpm-badge-ok">已安装</span>`;
  }
  return `<span class="mnpm-badge">未安装</span>`;
}

function findItemForModal(type, identifier) {
  if (!marketState) return null;
  if (type === 'local') return marketState.localItems.find(i => i.addonid === identifier);
  if (type === 'repo') return marketState.trackedRepos.find(i => i.repo.toLowerCase() === identifier.toLowerCase());
  if (type === 'catalog') return marketState.catalogItems.find(i => i.repo.toLowerCase() === identifier.toLowerCase());
  return null;
}

function renderInstalledPage() {
  const listEl = $('installed-list');
  const groupSelect = $('installed-group-filter');
  if (!marketState || !listEl) return;

  const groups = marketState.groups || [];
  const currentGroup = installedGroupFilter;
  groupSelect.innerHTML = `<option value="">全部分组</option>` +
    groups.map(g => `<option value="${escapeHTML(g.id)}">${escapeHTML(g.name)}</option>`).join('');
  groupSelect.value = groups.some(g => g.id === currentGroup) ? currentGroup : '';
  installedGroupFilter = groupSelect.value;

  const kw = ($('installed-search').value || '').trim().toLowerCase();
  const items = (marketState.localItems || []).filter(item => {
    if (installedFilter === 'updatable' && !item.hasUpdate) return false;
    if (installedFilter === 'pending' && !(item.status === 'pending_restart' || item.pendingRestart)) return false;
    if (installedFilter === 'disabled' && item.localStatus !== 'disabled') return false;
    if (installedFilter === 'unbound' && item.repo) return false;
    if (installedGroupFilter && item.groupId !== installedGroupFilter) return false;
    if (kw) {
      const hay = [item.title, item.addonid, item.author, item.repo, item.note].join(' ').toLowerCase();
      if (!hay.includes(kw)) return false;
    }
    return true;
  });

  if (items.length === 0) {
    listEl.innerHTML = `<div class="mnpm-empty">当前筛选条件下没有插件</div>`;
    return;
  }

  listEl.innerHTML = items.map(item => {
    const canInstallUpdate = item.targetAsset && item.targetAsset.downloadUrl && (item.hasUpdate || item.status === 'incompatible');
    const actionBtn = canInstallUpdate
      ? `<button type="button" class="mnpm-btn mnpm-btn-primary mnpm-btn-sm" data-action="install" data-url="${escapeHTML(item.targetAsset.downloadUrl)}" data-api-url="${escapeHTML(item.targetAsset.apiUrl || '')}" data-addonid="${escapeHTML(item.addonid)}" data-repo="${escapeHTML(item.repo)}" data-incompat="${item.status === 'incompatible' ? '1' : '0'}">更新到 v${escapeHTML(item.latestVersion)}</button>`
      : (!item.repo ? `<button type="button" class="mnpm-btn mnpm-btn-secondary mnpm-btn-sm" data-action="bind" data-addonid="${escapeHTML(item.addonid)}">绑定 GitHub</button>` : '');

    const toggleBtn = item.isSelf ? '' : (
      item.localStatus === 'disabled'
        ? `<button type="button" class="mnpm-btn mnpm-btn-secondary mnpm-btn-sm" data-action="enable" data-addonid="${escapeHTML(item.addonid)}">恢复启用</button>`
        : `<button type="button" class="mnpm-btn mnpm-btn-secondary mnpm-btn-sm" data-action="disable" data-addonid="${escapeHTML(item.addonid)}">停用</button>`
    );

    return `
      <article class="mnpm-card">
        <div class="mnpm-card-head">
          <div class="mnpm-card-title-wrap">
            <h3 class="mnpm-card-title">${escapeHTML(item.title)} ${statusBadgeHTML(item)}</h3>
            <div class="mnpm-meta">
              <code>${escapeHTML(item.addonid)}</code> · v${escapeHTML(item.version || '0.0.0')}
              ${item.author ? ` · ${escapeHTML(item.author)}` : ''}
              ${item.size ? ` · ${escapeHTML(formatBytes(item.size))}` : ''}
            </div>
            ${item.repo ? `<div class="mnpm-meta">仓库：${escapeHTML(item.repo)}（${item.channel === 'prerelease' ? '测试通道' : '正式通道'}）</div>` : ''}
            ${item.lastError ? `<div class="mnpm-meta" style="color:var(--danger)">检查失败：${escapeHTML(item.lastError)}</div>` : ''}
          </div>
          <button type="button" class="mnpm-star-btn" aria-pressed="${item.favorite ? 'true' : 'false'}" data-action="favorite" data-key="${escapeHTML(item.addonid)}" title="收藏">★</button>
        </div>
        ${item.note ? `<div class="mnpm-note-line">备注：${escapeHTML(item.note)}</div>` : ''}
        <div class="mnpm-card-actions">
          ${actionBtn}
          <button type="button" class="mnpm-btn mnpm-btn-secondary mnpm-btn-sm" data-action="detail" data-type="local" data-id="${escapeHTML(item.addonid)}">详情 / 历史</button>
          ${toggleBtn}
          ${item.isSelf ? '' : `<button type="button" class="mnpm-btn mnpm-btn-danger mnpm-btn-sm" data-action="uninstall" data-addonid="${escapeHTML(item.addonid)}" data-title="${escapeHTML(item.title)}">卸载</button>`}
        </div>
      </article>
    `;
  }).join('');
}

function renderReposPage() {
  const listEl = $('repos-list');
  if (!marketState || !listEl) return;
  const kw = ($('repos-search').value || '').trim().toLowerCase();
  const favOnly = $('repos-fav-only').checked;

  const items = (marketState.trackedRepos || []).filter(item => {
    if (favOnly && !item.favorite) return false;
    if (kw) {
      const hay = [item.repo, item.title, item.description, item.addonid, item.note].join(' ').toLowerCase();
      if (!hay.includes(kw)) return false;
    }
    return true;
  });

  if (items.length === 0) {
    listEl.innerHTML = `<div class="mnpm-empty">还没有追踪的 GitHub 仓库，在上方输入 owner/repo 即可自动捕捉最新 Release</div>`;
    return;
  }

  listEl.innerHTML = items.map(item => {
    const asset = item.targetAsset;
    const installLabel = item.installedVersion
      ? (item.hasUpdate ? `更新到 v${escapeHTML(item.latestVersion)}` : `重装 v${escapeHTML(item.latestVersion)}`)
      : (item.latestVersion ? `安装 v${escapeHTML(item.latestVersion)}` : '暂无包');

    return `
      <article class="mnpm-card">
        <div class="mnpm-card-head">
          <div class="mnpm-card-title-wrap">
            <h3 class="mnpm-card-title">${escapeHTML(item.title)} ${statusBadgeHTML(item)}</h3>
            <div class="mnpm-meta">
              ${escapeHTML(item.repo)} · ★ ${item.stars || 0}
              ${item.installedVersion ? ` · 本地 v${escapeHTML(item.installedVersion)}` : ''}
              ${item.latestVersion ? ` · 最新 v${escapeHTML(item.latestVersion)}` : ''}
            </div>
          </div>
          <button type="button" class="mnpm-star-btn" aria-pressed="${item.favorite ? 'true' : 'false'}" data-action="favorite" data-key="${escapeHTML(item.key)}" title="收藏">★</button>
        </div>
        ${item.note ? `<div class="mnpm-note-line">备注：${escapeHTML(item.note)}</div>` : `<p class="mnpm-summary">${escapeHTML(item.description || '暂无仓库简介')}</p>`}
        ${asset ? `<div class="mnpm-meta">附件：<code>${escapeHTML(asset.name)}</code>（${escapeHTML(formatBytes(asset.size))}）</div>` : ''}
        ${item.lastError ? `<div class="mnpm-meta" style="color:var(--danger)">检查失败：${escapeHTML(item.lastError)}</div>` : ''}
        <div class="mnpm-card-actions">
          ${asset ? `<button type="button" class="mnpm-btn mnpm-btn-primary mnpm-btn-sm" data-action="install" data-url="${escapeHTML(asset.downloadUrl)}" data-api-url="${escapeHTML(asset.apiUrl || '')}" data-addonid="${escapeHTML(item.addonid || '')}" data-repo="${escapeHTML(item.repo)}" data-incompat="${item.status === 'incompatible' ? '1' : '0'}">${installLabel}</button>` : ''}
          <button type="button" class="mnpm-btn mnpm-btn-secondary mnpm-btn-sm" data-action="detail" data-type="repo" data-id="${escapeHTML(item.repo)}">详情 / 日志</button>
          <button type="button" class="mnpm-btn mnpm-btn-danger mnpm-btn-sm" data-action="remove-repo" data-repo="${escapeHTML(item.repo)}">取消追踪</button>
        </div>
      </article>
    `;
  }).join('');
}

function catalogActionHTML(item) {
  const repo = escapeHTML(item.repo);
  const asset = item.targetAsset;
  if (item.installedFromOtherRepo || item.pendingRestart || item.status === 'pending_restart' || item.localStatus === 'disabled' || item.status === 'incompatible') return '';
  if (!asset && (!item.repoMeta || item.lastError)) {
    return `<button type="button" class="mnpm-btn mnpm-btn-secondary mnpm-btn-sm" data-action="inspect-catalog" data-repo="${repo}">查看可用版本</button>`;
  }
  if (item.localStatus === 'installed' && item.status !== 'update_available') return '';
  if (!asset) return '<span class="mnpm-muted">暂无可安装版本</span>';
  const label = item.status === 'update_available' ? '更新到 v' + escapeHTML(item.latestVersion) : '安装';
  return `<button type="button" class="mnpm-btn mnpm-btn-primary mnpm-btn-sm" data-action="install" data-url="${escapeHTML(asset.downloadUrl)}" data-api-url="${escapeHTML(asset.apiUrl || '')}" data-addonid="${escapeHTML(item.addonid)}" data-repo="${repo}">${label}</button>`;
}

function subscribeSource(url, name, fromForm = false) {
  return runWithBusy(async () => {
    showBanner('正在读取插件目录…');
    marketState = await MNBridge.send('addSource', { url, name });
    if (fromForm) {
      $('add-source-url').value = '';
      $('add-source-name').value = '';
    }
    renderAll();
    showBanner('索引源订阅成功');
  });
}

function renderCatalogPage() {
  const sourceEl = $('source-list');
  const tagsEl = $('catalog-tags');
  const listEl = $('catalog-list');
  if (!marketState || !listEl) return;

  const sources = marketState.sources || [];
  $('btn-subscribe-community').hidden = sources.some(src => src.url === marketState.communityCatalogUrl);
  sourceEl.innerHTML = sources.map(src => `
        <span class="mnpm-source-pill">
          <input type="checkbox" ${src.enabled ? 'checked' : ''} data-action="toggle-source" data-url="${escapeHTML(src.url)}">
          <span>${escapeHTML(src.name)}${src.kind === 'file' ? ' · 本地文件' : ''}</span>
          ${src.enabled ? `<button type="button" class="mnpm-source-bind" data-action="bind-source" data-url="${escapeHTML(src.url)}">绑定已安装插件</button>` : ''}
          <button type="button" data-action="remove-source" data-url="${escapeHTML(src.url)}" title="移除源">×</button>
        </span>
      `).join('');

  const allItems = marketState.catalogItems || [];
  const tagSet = new Set();
  allItems.forEach(it => (it.tags || []).forEach(t => tagSet.add(t)));
  const tags = Array.from(tagSet);
  if (selectedCatalogTag && !tagSet.has(selectedCatalogTag)) selectedCatalogTag = '';
  tagsEl.innerHTML = tags.length === 0 ? '' :
    [`<button type="button" class="mnpm-chip ${selectedCatalogTag === '' ? 'active' : ''}" data-cat-tag="">全部</button>`]
      .concat(tags.map(t => `<button type="button" class="mnpm-chip ${selectedCatalogTag === t ? 'active' : ''}" data-cat-tag="${escapeHTML(t)}">${escapeHTML(t)}</button>`))
      .join('');

  const kw = ($('catalog-search').value || '').trim().toLowerCase();
  const favOnly = $('catalog-fav-only').checked;
  const sortMode = $('catalog-sort').value;

  const filtered = allItems.filter(item => {
    if (favOnly && !item.favorite) return false;
    if (selectedCatalogTag && !(item.tags || []).includes(selectedCatalogTag)) return false;
    if (kw) {
      const hay = [item.title, item.author, item.summary, item.repo, (item.tags || []).join(' ')].join(' ').toLowerCase();
      if (!hay.includes(kw)) return false;
    }
    return true;
  }).slice();

  if (sortMode === 'stars') filtered.sort((a, b) => (b.stars || 0) - (a.stars || 0));
  else if (sortMode === 'name') filtered.sort((a, b) => a.title.localeCompare(b.title));

  if (filtered.length === 0) {
    listEl.innerHTML = `<div class="mnpm-empty">${sources.length === 0 ? '订阅或导入目录后，可在这里浏览插件' : '没有匹配的目录插件'}</div>`;
    return;
  }

  listEl.innerHTML = filtered.map(item => `
    <article class="mnpm-card">
      <div class="mnpm-card-head">
        <div class="mnpm-card-title-wrap">
          <h3 class="mnpm-card-title">${escapeHTML(item.title)} ${statusBadgeHTML(item)}</h3>
          <div class="mnpm-meta">${escapeHTML(item.author)} · ${escapeHTML(item.repo)} · ★ ${item.stars || 0}</div>
        </div>
        <button type="button" class="mnpm-star-btn" aria-pressed="${item.favorite ? 'true' : 'false'}" data-action="favorite" data-key="${escapeHTML(item.key)}" title="收藏">★</button>
      </div>
      <p class="mnpm-summary">${escapeHTML(item.summary || '暂无简介')}</p>
      <div class="mnpm-card-actions">
        ${catalogActionHTML(item)}
        <button type="button" class="mnpm-btn mnpm-btn-secondary mnpm-btn-sm" data-action="detail" data-type="catalog" data-id="${escapeHTML(item.repo)}">详情 / README</button>
      </div>
    </article>
  `).join('');
}

function renderSettingsPage() {
  if (!marketState) return;
  const st = marketState.settings || {};
  $('setting-check-interval').value = st.checkInterval || 'startup';
  $('setting-prerelease-default').checked = Boolean(st.includePrereleaseDefault);
  $('setting-proxy-mode').value = st.proxyMode || 'auto';
  $('setting-proxy-prefix').value = st.customProxyPrefix || '';
  $('setting-token-status').textContent = st.hasGithubToken ? `已配置（${st.githubToken}）` : '未配置 Token（匿名配额 60 次/小时）';
  $('about-env-info').textContent = `当前宿主：${marketState.osType || ''} · MarginNote ${marketState.appVersion || '未知'}`;
}

function renderAll() {
  if (!marketState) return;
  const updatable = marketState.updatableCount || 0;
  const badge = $('badge-installed-updates');
  badge.textContent = String(updatable);
  badge.hidden = updatable <= 0;

  const updateAllBtn = $('btn-update-all');
  updateAllBtn.hidden = updatable <= 0;
  updateAllBtn.textContent = `全部更新 (${updatable})`;

  if (marketState.pendingRestartCount > 0 && $('mnpm-banner').hidden) {
    showBanner(`已有 ${marketState.pendingRestartCount} 个插件完成磁盘替换或状态调整，重启 MarginNote 后生效`, 'warn');
  }

  renderInstalledPage();
  renderReposPage();
  renderCatalogPage();
  renderSettingsPage();
  if (!$('mnpm-modal').hidden && modalContext) renderModalContent();
}

function renderModalContent() {
  const modalTabsEl = document.querySelector('.mnpm-modal-tabs');
  const exporting = modalContext.mode === 'export-catalog';
  const binding = modalContext.mode === 'batch-bind';
  $('modal-body').classList.toggle('mnpm-export-body', exporting);
  $('modal-footer').hidden = !exporting && !binding;
  $('btn-save-catalog').hidden = $('btn-copy-catalog-json').hidden = !exporting;
  $('btn-apply-bindings').hidden = !binding;
  if (binding) {
    modalTabsEl.hidden = true;
    $('modal-title').textContent = '批量绑定 GitHub';
    $('modal-subtitle').textContent = modalContext.source ? '当前目录：' + modalContext.source.name : '按插件声明和已启用目录匹配仓库。';
    $('modal-body').innerHTML = modalContext.rows.map(row => {
      const unique = row.repos.length === 1;
      const name = escapeHTML(row.title || row.addonid);
      const options = row.repos.map(repo => `<option value="${escapeHTML(repo)}">${escapeHTML(repo)}</option>`);
      const repoField = unique
        ? `<span class="mnpm-muted">${escapeHTML(row.repos[0])}</span>`
        : `<select class="mnpm-select" aria-label="${name} 的 GitHub 仓库"><option value="">选择仓库</option>${options.join('')}</select>`;
      return `<div class="mnpm-binding-row" data-binding-row="${escapeHTML(row.addonid)}">
        <label><input type="checkbox" ${unique ? 'checked' : 'disabled'}><strong>${name}</strong></label>
        ${repoField}
      </div>`;
    }).join('') || (modalContext.source ? '<p class="mnpm-muted">此目录没有与已安装插件匹配的待绑定仓库。</p>' : '<p class="mnpm-muted">没有可批量绑定的插件。可订阅或导入包含插件 ID 的目录，也可手动绑定。</p>');
    updateBindingCount();
    return;
  }
  if (exporting) {
    if (modalTabsEl) modalTabsEl.hidden = true;
    $('modal-title').textContent = '生成社区目录 plugins.json';
    $('modal-subtitle').textContent = '汇总已绑定插件与已追踪仓库';
    $('modal-body').innerHTML = `
      <div class="mnpm-export-fields">
          <label class="mnpm-field">
            <span>目录名称</span>
            <input id="catalog-export-name" class="mnpm-input" type="text" value="${escapeHTML(modalContext.catalogName || '')}">
          </label>
          <label class="mnpm-field">
            <span>目录作者</span>
            <input id="catalog-export-author" class="mnpm-input" type="text" value="${escapeHTML(modalContext.catalogAuthor || '')}">
          </label>
          <button type="button" id="btn-regenerate-catalog" class="mnpm-btn mnpm-btn-secondary">重新生成</button>
        </div>
      <p class="mnpm-help">共收录 <strong>${modalContext.exportCount || 0}</strong> 个插件。分享此文件的 Raw 链接，其他人即可订阅。</p>
      <textarea id="catalog-export-textarea" class="mnpm-textarea" aria-label="目录 JSON 预览" readonly>${escapeHTML(modalContext.exportJson || '')}</textarea>
    `;
    return;
  }

  if (modalTabsEl) modalTabsEl.hidden = false;
  const item = findItemForModal(modalContext.type, modalContext.id);
  if (!item) {
    $('mnpm-modal').hidden = true;
    return;
  }
  $('modal-title').textContent = item.title || item.repo;
  $('modal-subtitle').textContent = [item.addonid, item.repo, item.author].filter(Boolean).join(' · ');

  const body = $('modal-body');
  if (modalContext.tab === 'releases') {
    const releases = item.releases || [];
    const backups = item.backups || [];
    const releaseKeys = releases.map((rel, index) => String(rel.id || rel.tagName || index));
    if (!modalContext.expandedReleaseIds) {
      modalContext.expandedReleaseIds = new Set(releaseKeys.length > 0 ? [releaseKeys[0]] : []);
    }
    const allExpanded = releaseKeys.length > 0 && releaseKeys.every(k => modalContext.expandedReleaseIds.has(k));
    const topbarHTML = releases.length > 1 ? `
      <div class="mnpm-release-topbar">
        <span class="mnpm-muted">共 ${releases.length} 个历史版本（默认展开最新版）</span>
        <button type="button" class="mnpm-btn mnpm-btn-ghost mnpm-btn-sm" data-toggle-all-releases="1">${allExpanded ? '全部折叠' : '全部展开'}</button>
      </div>
    ` : '';
    const releaseHTML = releases.length === 0
      ? `<p class="mnpm-muted">暂无 GitHub Releases 记录（可在右上角或列表点击“检查更新”刷新）</p>`
      : topbarHTML + releases.map((rel, index) => {
          const relKey = releaseKeys[index];
          const isExpanded = modalContext.expandedReleaseIds.has(relKey);
          const assets = rel.assets || [];
          const assetSelectHTML = assets.length > 1
            ? `<select class="mnpm-select mnpm-asset-pick" data-rel-id="${escapeHTML(relKey)}">${assets.map(a => `<option value="${escapeHTML(a.downloadUrl)}">${escapeHTML(a.name)} (${escapeHTML(formatBytes(a.size))})</option>`).join('')}</select>`
            : '';
          const defaultAsset = assets[0];
          const isCurrent = item.version && rel.version === item.version;
          const dateText = rel.publishedAt ? String(rel.publishedAt).slice(0, 10) : '';
          return `
            <div class="mnpm-release-row">
              <div class="mnpm-release-head">
                <button type="button" class="mnpm-release-toggle" data-toggle-release="${escapeHTML(relKey)}" aria-expanded="${isExpanded ? 'true' : 'false'}">
                  <span class="mnpm-chevron" aria-hidden="true">▶</span>
                  <strong>${escapeHTML(rel.name || rel.tagName)}</strong>
                  <span class="mnpm-badge">${escapeHTML(rel.tagName)}</span>
                  ${rel.prerelease ? `<span class="mnpm-badge mnpm-badge-warn">Pre-release</span>` : ''}
                  ${isCurrent ? `<span class="mnpm-badge mnpm-badge-ok">当前版本</span>` : ''}
                  ${dateText ? `<span class="mnpm-muted">${escapeHTML(dateText)}</span>` : ''}
                </button>
                <div class="mnpm-row-actions">
                  ${assetSelectHTML}
                  ${defaultAsset ? `<button type="button" class="mnpm-btn mnpm-btn-primary mnpm-btn-sm" data-modal-install="${escapeHTML(defaultAsset.downloadUrl)}" data-api-url="${escapeHTML(defaultAsset.apiUrl || '')}" data-rel-id="${escapeHTML(relKey)}">安装此版本</button>` : `<span class="mnpm-muted">无 .mnaddon 附件</span>`}
                </div>
              </div>
              <div class="mnpm-release-notes mnpm-md" data-release-notes="${escapeHTML(relKey)}" ${isExpanded ? '' : 'hidden'}>${renderSafeMarkdown(rel.body || '暂无更新说明', { repo: item.repo })}</div>
            </div>
          `;
        }).join('');

    const backupHTML = backups.length === 0 ? '' : `
      <div class="mnpm-card">
        <h3>本地备份快速回滚</h3>
        ${backups.map(b => `
          <div class="mnpm-release-head">
            <span>备份 v${escapeHTML(b.version || '未知')} <small class="mnpm-muted">${escapeHTML(b.backupName)}</small></span>
            <button type="button" class="mnpm-btn mnpm-btn-secondary mnpm-btn-sm" data-modal-rollback="${escapeHTML(b.backupName)}">回滚此备份</button>
          </div>
        `).join('')}
      </div>
    `;
    body.innerHTML = releaseHTML + backupHTML;
  } else if (modalContext.tab === 'readme') {
    if (!item.repo) {
      body.innerHTML = `<p class="mnpm-muted">该插件尚未绑定 GitHub 仓库，请先到“绑定、分组与备注”页绑定仓库。</p>`;
    } else if (modalContext.readmeLoading) {
      body.innerHTML = `<p class="mnpm-muted">正在加载 ${escapeHTML(item.repo)} 的 README...</p>`;
    } else if (modalContext.readmeError) {
      body.innerHTML = `<p class="mnpm-muted" style="color:var(--danger)">${escapeHTML(modalContext.readmeError)}</p>`;
    } else {
      const branch = item.repoMeta && item.repoMeta.defaultBranch ? item.repoMeta.defaultBranch : 'main';
      body.innerHTML = `
        <div class="mnpm-row-actions">
          <button type="button" class="mnpm-btn mnpm-btn-secondary mnpm-btn-sm" data-open-url="https://github.com/${escapeHTML(item.repo)}">在浏览器打开 GitHub 仓库</button>
        </div>
        <div class="mnpm-md">${renderSafeMarkdown(modalContext.readmeText || '', { repo: item.repo, branch })}</div>
      `;
    }
  } else {
    const groups = marketState.groups || [];
    const key = item.addonid || item.key;
    body.innerHTML = `
      <div class="mnpm-card">
        <label class="mnpm-field">
          <span>个人备注（仅保存在本地，在列表代替作者简介展示）</span>
          <input id="modal-note-input" class="mnpm-input" type="text" maxlength="300" value="${escapeHTML(item.note || '')}" placeholder="例如：用来做卡片批量整理，快捷键 Cmd+Shift+M">
        </label>
        <label class="mnpm-field">
          <span>所属分组</span>
          <select id="modal-group-select" class="mnpm-select">
            <option value="">未分组</option>
            ${groups.map(g => `<option value="${escapeHTML(g.id)}" ${item.groupId === g.id ? 'selected' : ''}>${escapeHTML(g.name)}</option>`).join('')}
          </select>
        </label>
        ${item.addonid ? `
          <label class="mnpm-field">
            <span>绑定的 GitHub 仓库</span>
            <input id="modal-bind-repo" class="mnpm-input" type="text" value="${escapeHTML(item.repo || '')}" placeholder="owner/repo（留空保存即解绑）">
          </label>
        ` : ''}
        ${item.repo ? `
          <label class="mnpm-field">
            <span>仓库发布通道</span>
            <select id="modal-channel-select" class="mnpm-select">
              <option value="stable" ${item.channel !== 'prerelease' ? 'selected' : ''}>仅正式版 (Stable)</option>
              <option value="prerelease" ${item.channel === 'prerelease' ? 'selected' : ''}>包含测试版 (Pre-release)</option>
            </select>
          </label>
        ` : ''}
        <div class="mnpm-row-actions">
          ${item.hasUpdate && item.latestVersion ? `<button type="button" class="mnpm-btn mnpm-btn-secondary mnpm-btn-sm" data-modal-ignore="${escapeHTML(item.latestVersion)}" data-key="${escapeHTML(key)}">忽略 v${escapeHTML(item.latestVersion)} 提醒</button>` : ''}
          <button type="button" id="modal-save-manage" class="mnpm-btn mnpm-btn-primary">保存管理设置</button>
        </div>
      </div>
    `;
  }
}

async function openModal(type, id) {
  modalContext = { mode: 'detail', type, id, tab: 'releases', readmeText: '', readmeLoading: false, readmeError: '', expandedReleaseIds: null };
  document.querySelectorAll('[data-modal-tab]').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.modalTab === 'releases');
  });
  $('mnpm-modal').hidden = false;
  renderModalContent();
}

async function openExportCatalogModal() {
  const defaultName = 'MarginNote 插件目录';
  const defaultAuthor = '';
  await runWithBusy(async () => {
    showBanner('正在汇总插件信息生成 plugins.json...');
    const res = await MNBridge.send('exportCatalogJson', {
      name: defaultName,
      author: defaultAuthor
    });
    modalContext = {
      mode: 'export-catalog',
      catalogName: defaultName,
      catalogAuthor: defaultAuthor,
      exportJson: res.json || '',
      exportCount: res.count || 0
    };
    showBanner('');
    $('modal-feedback').textContent = '';
    $('mnpm-modal').hidden = false;
    renderModalContent();
  });
}

function openBindingDialog(source) {
  return runWithBusy(async () => {
    const rows = await MNBridge.send('getBindingCandidates', { sourceUrl: source && source.url });
    modalContext = { mode: 'batch-bind', rows, source };
    $('modal-feedback').textContent = '';
    $('mnpm-modal').hidden = false;
    renderModalContent();
  });
}

function selectedBindings() {
  return Array.from($('modal-body').querySelectorAll('[data-binding-row]')).flatMap((row, index) => {
    if (!row.querySelector('input').checked) return [];
    const select = row.querySelector('select');
    const repo = select ? select.value : modalContext.rows[index].repos[0];
    return repo ? [{ addonid: row.dataset.bindingRow, repo }] : [];
  });
}

function updateBindingCount() {
  const count = selectedBindings().length;
  $('btn-apply-bindings').textContent = '绑定所选 ' + count + ' 项';
  $('btn-apply-bindings').disabled = count === 0;
}

async function loadModalReadme() {
  const item = findItemForModal(modalContext.type, modalContext.id);
  if (!item || !item.repo) return;
  modalContext.readmeLoading = true;
  modalContext.readmeError = '';
  renderModalContent();
  try {
    const res = await MNBridge.send('fetchReadme', { repo: item.repo });
    modalContext.readmeText = res.markdown || '';
  } catch (err) {
    modalContext.readmeError = String(err.message || err);
  } finally {
    modalContext.readmeLoading = false;
    if (!$('mnpm-modal').hidden && modalContext.tab === 'readme') renderModalContent();
  }
}

async function runWithBusy(taskFn) {
  if (busyTask) {
    showBanner('当前有任务正在执行，请稍候...', 'warn');
    return;
  }
  busyTask = true;
  $('btn-check-updates').disabled = true;
  $('btn-update-all').disabled = true;
  try {
    await taskFn();
  } catch (err) {
    showBanner(String((err && err.message) || err), 'error');
  } finally {
    busyTask = false;
    $('btn-check-updates').disabled = false;
    $('btn-update-all').disabled = false;
  }
}

async function refreshState() {
  marketState = await MNBridge.send('getMarketState');
  renderAll();
}

async function handleInstall(url, addonid, repo, incompatFlag, apiUrl = '') {
  let forceIncompatible = false;
  if (incompatFlag) {
    const ok = await openDialog({
      title: '版本兼容性提醒',
      message: '目标插件声明的最低 MarginNote 版本高于当前客户端，强行安装可能存在兼容风险，是否仍继续安装？',
      danger: true
    });
    if (!ok) return;
    forceIncompatible = true;
  }
  await runWithBusy(async () => {
    showBanner('正在下载并校验 .mnaddon 安装包...');
    const res = await MNBridge.send('installAddon', {
      url,
      apiUrl,
      expectedAddonId: addonid || '',
      repo: repo || '',
      forceIncompatible
    });
    marketState = res.snapshot;
    renderAll();
    showBanner(`已成功安装 ${res.install.title} v${res.install.version}，重启 MarginNote 后生效`, 'warn');
  });
}

function bindEvents() {
  TABS.forEach(tab => {
    $('tab-' + tab).addEventListener('click', () => selectTab(tab));
  });

  MNBridge.onEvent((eventName, data) => {
    if (eventName === 'progress' && data) {
      if (data.stage === 'checking') {
        showBanner(`正在检查更新 (${data.finished}/${data.total})：${data.current}`);
      } else if (data.message) {
        showBanner(data.message);
      }
    }
  });

  $('btn-check-updates').addEventListener('click', () => runWithBusy(async () => {
    showBanner('正在连接 GitHub 检查最新版本...');
    const res = await MNBridge.send('checkUpdates', { force: true });
    marketState = res.snapshot;
    renderAll();
    const errText = res.errors && res.errors.length ? `（${res.errors.length} 个仓库失败）` : '';
    showBanner(`检查完成：已检查 ${res.checkedRepos} 个仓库，发现 ${marketState.updatableCount} 个可更新插件${errText}`);
  }));

  $('btn-update-all').addEventListener('click', () => runWithBusy(async () => {
    const targets = (marketState.localItems || []).filter(it => it.hasUpdate && it.targetAsset && it.targetAsset.downloadUrl);
    if (targets.length === 0) return;
    const succeeded = [];
    const failed = [];
    for (let i = 0; i < targets.length; i++) {
      const it = targets[i];
      showBanner(`正在批量更新 (${i + 1}/${targets.length})：${it.title} v${it.latestVersion}...`);
      try {
        const res = await MNBridge.send('installAddon', {
          url: it.targetAsset.downloadUrl,
          apiUrl: it.targetAsset.apiUrl || '',
          expectedAddonId: it.addonid,
          repo: it.repo
        });
        marketState = res.snapshot;
        succeeded.push(it.title);
      } catch (err) {
        failed.push({ title: it.title, reason: String((err && err.message) || err) });
      }
    }
    renderAll();
    if (failed.length === 0) {
      showBanner(`全部更新完成：成功 ${succeeded.length} 个，请重启 MarginNote 生效`, 'warn');
    } else {
      const detail = failed.map(f => `${f.title}（${f.reason}）`).join('；');
      const suffix = succeeded.length > 0 ? '；已成功更新的插件重启 MarginNote 后生效' : '';
      showBanner(
        `批量更新完成：成功 ${succeeded.length} 个，失败 ${failed.length} 个：${detail}${suffix}`,
        succeeded.length === 0 ? 'error' : 'warn'
      );
    }
  }));

  $('installed-search').addEventListener('input', renderInstalledPage);
  $('installed-group-filter').addEventListener('change', e => {
    installedGroupFilter = e.target.value;
    renderInstalledPage();
  });
  $('installed-status-chips').addEventListener('click', e => {
    const btn = e.target.closest('[data-filter]');
    if (!btn) return;
    installedFilter = btn.dataset.filter;
    document.querySelectorAll('#installed-status-chips .mnpm-chip').forEach(el => {
      el.classList.toggle('active', el === btn);
    });
    renderInstalledPage();
  });
  $('btn-new-group').addEventListener('click', async () => {
    const name = await openDialog({ title: '新建插件分组', message: '输入分组名称（例如：AI 工具、刷题辅助）', inputValue: '' });
    if (!name || !name.trim()) return;
    await runWithBusy(async () => {
      marketState = await MNBridge.send('createGroup', { name: name.trim() });
      renderAll();
    });
  });

  $('add-repo-form').addEventListener('submit', e => {
    e.preventDefault();
    const repo = $('add-repo-input').value.trim();
    const channel = $('add-repo-channel').value;
    if (!repo) return;
    runWithBusy(async () => {
      showBanner('正在读取 GitHub 仓库 Releases...');
      const res = await MNBridge.send('addRepo', { repo, channel });
      marketState = res.snapshot;
      $('add-repo-input').value = '';
      renderAll();
      showBanner(`已添加追踪仓库 ${res.repo.fullName}`);
    });
  });
  $('repos-search').addEventListener('input', renderReposPage);
  $('repos-fav-only').addEventListener('change', renderReposPage);

  $('btn-batch-bind').addEventListener('click', () => openBindingDialog());
  $('modal-body').addEventListener('change', e => {
    const row = e.target.closest('[data-binding-row]');
    if (!row) return;
    if (e.target.tagName === 'SELECT') {
      const check = row.querySelector('input');
      check.disabled = !e.target.value;
      check.checked = Boolean(e.target.value);
    }
    updateBindingCount();
  });
  $('btn-apply-bindings').addEventListener('click', () => runWithBusy(async () => {
    const res = await MNBridge.send('bindInstalledRepos', { items: selectedBindings(), sourceUrl: modalContext.source && modalContext.source.url });
    marketState = res.snapshot;
    $('mnpm-modal').hidden = true;
    renderAll();
    showBanner('已绑定 ' + res.bound + ' 个插件');
  }));
  $('btn-export-catalog-repos').addEventListener('click', () => openExportCatalogModal());
  $('btn-export-catalog-source').addEventListener('click', () => openExportCatalogModal());

  $('btn-import-catalog').addEventListener('click', () => $('catalog-file-input').click());
  $('catalog-file-input').addEventListener('change', e => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    runWithBusy(async () => {
      const json = await file.text();
      const res = await MNBridge.send('importCatalogFile', { filename: file.name, json });
      marketState = res.snapshot;
      renderAll();
      showBanner(`已${res.updated ? '更新' : '导入'}本地目录，共 ${res.count} 个插件`);
    });
  });

  $('add-source-form').addEventListener('submit', e => {
    e.preventDefault();
    const url = $('add-source-url').value.trim();
    const name = $('add-source-name').value.trim();
    if (!url) return;
    subscribeSource(url, name, true);
  });
  $('catalog-search').addEventListener('input', renderCatalogPage);
  $('catalog-sort').addEventListener('change', renderCatalogPage);
  $('catalog-fav-only').addEventListener('change', renderCatalogPage);
  $('catalog-tags').addEventListener('click', e => {
    const btn = e.target.closest('[data-cat-tag]');
    if (!btn) return;
    selectedCatalogTag = btn.dataset.catTag;
    renderCatalogPage();
  });

  // 委托处理列表内各类插件操作按钮。
  $('mnpm-app').addEventListener('click', async e => {
    const ext = e.target.closest('[data-external-href], [data-open-url]');
    if (ext) {
      e.preventDefault();
      const targetUrl = ext.dataset.externalHref || ext.dataset.openUrl;
      MNBridge.send('openExternalUrl', { url: targetUrl }).catch(() => {});
      return;
    }

    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const action = btn.dataset.action;

    if (action === 'favorite') {
      marketState = await MNBridge.send('toggleFavorite', { key: btn.dataset.key });
      renderAll();
    } else if (action === 'detail') {
      openModal(btn.dataset.type, btn.dataset.id);
    } else if (action === 'install') {
      handleInstall(btn.dataset.url, btn.dataset.addonid, btn.dataset.repo, btn.dataset.incompat === '1', btn.dataset.apiUrl || '');
    } else if (action === 'bind') {
      const repo = await openDialog({
        title: '绑定 GitHub 仓库',
        message: `为 ${btn.dataset.addonid} 绑定 GitHub 仓库，之后可自动捕捉最新 Release。`,
        inputValue: '',
        placeholder: 'owner/repo 或 GitHub 链接'
      });
      if (!repo || !repo.trim()) return;
      runWithBusy(async () => {
        showBanner('正在关联并拉取仓库版本...');
        marketState = await MNBridge.send('bindLocalAddon', { addonid: btn.dataset.addonid, repo: repo.trim() });
        renderAll();
        showBanner('GitHub 仓库绑定成功');
      });
    } else if (action === 'disable') {
      const ok = await openDialog({ title: '停用插件', message: '停用后插件将移入归档区，重启 MarginNote 后生效，随时可一键恢复。' });
      if (!ok) return;
      runWithBusy(async () => {
        const res = await MNBridge.send('disableAddon', { addonid: btn.dataset.addonid });
        marketState = res.snapshot;
        renderAll();
        showBanner('已将插件移至停用归档区，重启 MarginNote 后生效', 'warn');
      });
    } else if (action === 'enable') {
      runWithBusy(async () => {
        const res = await MNBridge.send('enableAddon', { addonid: btn.dataset.addonid });
        marketState = res.snapshot;
        renderAll();
        showBanner('已恢复启用该插件，重启 MarginNote 后生效', 'warn');
      });
    } else if (action === 'uninstall') {
      const ok = await openDialog({ title: '确认卸载插件', message: `确定卸载「${btn.dataset.title}」吗？卸载前会自动留存一份本地备份。`, danger: true });
      if (!ok) return;
      runWithBusy(async () => {
        const res = await MNBridge.send('uninstallAddon', { addonid: btn.dataset.addonid });
        marketState = res.snapshot;
        renderAll();
        showBanner('已卸载并留存备份，重启 MarginNote 后生效', 'warn');
      });
    } else if (action === 'remove-repo') {
      runWithBusy(async () => {
        marketState = await MNBridge.send('removeRepo', { repo: btn.dataset.repo });
        renderAll();
        showBanner('已移除该仓库追踪');
      });
    } else if (action === 'subscribe-community') {
      subscribeSource(marketState.communityCatalogUrl, '乔木Joe的插件目录');
    } else if (action === 'inspect-catalog') {
      runWithBusy(async () => {
        marketState = await MNBridge.send('inspectCatalogRepo', { repo: btn.dataset.repo });
        renderAll();
        await openModal('catalog', btn.dataset.repo);
      });
    } else if (action === 'bind-source') {
      const source = marketState.sources.find(src => src.url === btn.dataset.url);
      if (source) openBindingDialog(source);
    } else if (action === 'remove-source') {
      runWithBusy(async () => {
        marketState = await MNBridge.send('removeSource', { url: btn.dataset.url });
        renderAll();
      });
    }
  });

  $('source-list').addEventListener('change', e => {
    const input = e.target.closest('[data-action="toggle-source"]');
    if (!input) return;
    runWithBusy(async () => {
      marketState = await MNBridge.send('toggleSource', { url: input.dataset.url, enabled: input.checked });
      renderAll();
    });
  });

  // 设置与备份事件。
  $('btn-save-settings').addEventListener('click', () => runWithBusy(async () => {
    const tokenInput = $('setting-github-token').value;
    const payload = {
      checkInterval: $('setting-check-interval').value,
      includePrereleaseDefault: $('setting-prerelease-default').checked,
      proxyMode: $('setting-proxy-mode').value,
      customProxyPrefix: $('setting-proxy-prefix').value.trim(),
      tokenProvided: tokenInput.length > 0,
      githubToken: tokenInput.trim()
    };
    marketState = await MNBridge.send('saveSettings', payload);
    $('setting-github-token').value = '';
    renderAll();
    showBanner('设置已保存');
  }));

  $('btn-clear-token').addEventListener('click', () => runWithBusy(async () => {
    marketState = await MNBridge.send('saveSettings', { tokenProvided: true, githubToken: '' });
    $('setting-github-token').value = '';
    renderAll();
    showBanner('已清除 GitHub Token');
  }));

  $('btn-export-backup').addEventListener('click', () => runWithBusy(async () => {
    const res = await MNBridge.send('exportBackup');
    $('backup-json-box').value = res.json || '';
    showBanner('已生成备份 JSON，可复制保存或换机导入');
  }));

  $('btn-copy-backup').addEventListener('click', async () => {
    const text = $('backup-json-box').value;
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      showBanner('备份 JSON 已复制到剪贴板');
    } catch (_) {
      $('backup-json-box').select();
      showBanner('已选中备份文本，请手动复制');
    }
  });

  $('btn-import-backup-file').addEventListener('click', () => $('backup-file-input').click());
  $('backup-file-input').addEventListener('change', async e => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    const text = await file.text();
    $('backup-json-box').value = text;
    runWithBusy(async () => {
      const res = await MNBridge.send('importBackup', { json: text });
      marketState = res.snapshot;
      renderAll();
      showBanner(`合并导入成功：新增 ${res.stats.addedRepos} 个仓库、${res.stats.addedSources} 个索引源、${res.stats.mergedNotes} 条备注`);
    });
  });

  $('btn-import-backup-text').addEventListener('click', () => {
    const text = $('backup-json-box').value.trim();
    if (!text) return;
    runWithBusy(async () => {
      const res = await MNBridge.send('importBackup', { json: text });
      marketState = res.snapshot;
      renderAll();
      showBanner(`合并导入成功：新增 ${res.stats.addedRepos} 个仓库、${res.stats.addedSources} 个索引源、${res.stats.mergedNotes} 条备注`);
    });
  });

  $('btn-cleanup-temp').addEventListener('click', () => runWithBusy(async () => {
    const res = await MNBridge.send('cleanupTemp');
    showBanner(`临时目录清理完成（移入回收 ${res.moved || 0} 项）`);
  }));

  $('btn-export-logs').addEventListener('click', () => runWithBusy(async () => {
    const res = await MNBridge.send('exportLogs');
    const box = $('diagnostic-log-box');
    box.textContent = res.text || '';
    box.hidden = false;
    try { await navigator.clipboard.writeText(res.text || ''); } catch (_) {}
    showBanner('已生成脱敏诊断日志');
  }));

  // 详情弹窗事件。
  $('modal-close').addEventListener('click', () => { $('mnpm-modal').hidden = true; });
  $('mnpm-modal').addEventListener('click', e => {
    if (e.target === $('mnpm-modal')) { $('mnpm-modal').hidden = true; return; }
    const tabBtn = e.target.closest('[data-modal-tab]');
    if (tabBtn && modalContext) {
      modalContext.tab = tabBtn.dataset.modalTab;
      document.querySelectorAll('[data-modal-tab]').forEach(el => el.classList.toggle('active', el === tabBtn));
      if (modalContext.tab === 'readme' && !modalContext.readmeText && !modalContext.readmeLoading) loadModalReadme();
      else renderModalContent();
      return;
    }

    const toggleRelBtn = e.target.closest('[data-toggle-release]');
    if (toggleRelBtn && modalContext) {
      const key = toggleRelBtn.dataset.toggleRelease;
      if (!modalContext.expandedReleaseIds) modalContext.expandedReleaseIds = new Set();
      const willExpand = !modalContext.expandedReleaseIds.has(key);
      if (willExpand) modalContext.expandedReleaseIds.add(key);
      else modalContext.expandedReleaseIds.delete(key);
      toggleRelBtn.setAttribute('aria-expanded', String(willExpand));
      const notesEl = Array.from(document.querySelectorAll('[data-release-notes]')).find(el => el.dataset.releaseNotes === key);
      if (notesEl) notesEl.hidden = !willExpand;
      const allBtn = document.querySelector('[data-toggle-all-releases]');
      if (allBtn) {
        const allKeys = Array.from(document.querySelectorAll('[data-toggle-release]')).map(el => el.dataset.toggleRelease);
        const allExpanded = allKeys.length > 0 && allKeys.every(k => modalContext.expandedReleaseIds.has(k));
        allBtn.textContent = allExpanded ? '全部折叠' : '全部展开';
      }
      return;
    }

    const toggleAllBtn = e.target.closest('[data-toggle-all-releases]');
    if (toggleAllBtn && modalContext) {
      const btns = Array.from(document.querySelectorAll('[data-toggle-release]'));
      const allKeys = btns.map(el => el.dataset.toggleRelease);
      const currentlyAll = allKeys.length > 0 && modalContext.expandedReleaseIds && allKeys.every(k => modalContext.expandedReleaseIds.has(k));
      modalContext.expandedReleaseIds = currentlyAll ? new Set() : new Set(allKeys);
      btns.forEach(btn => btn.setAttribute('aria-expanded', String(!currentlyAll)));
      document.querySelectorAll('[data-release-notes]').forEach(el => { el.hidden = currentlyAll; });
      toggleAllBtn.textContent = currentlyAll ? '全部展开' : '全部折叠';
      return;
    }

    const instBtn = e.target.closest('[data-modal-install]');
    if (instBtn && modalContext) {
      const item = findItemForModal(modalContext.type, modalContext.id);
      const picker = Array.from(document.querySelectorAll('.mnpm-asset-pick')).find(el => el.dataset.relId === instBtn.dataset.relId);
      const url = picker ? picker.value : instBtn.dataset.modalInstall;
      let apiUrl = instBtn.dataset.apiUrl || '';
      if (picker && item && Array.isArray(item.releases)) {
        const rel = item.releases.find((r, idx) => String(r.id || r.tagName || idx) === instBtn.dataset.relId);
        const matchedAsset = rel && Array.isArray(rel.assets) ? rel.assets.find(a => a.downloadUrl === url) : null;
        if (matchedAsset && matchedAsset.apiUrl) apiUrl = matchedAsset.apiUrl;
      }
      $('mnpm-modal').hidden = true;
      handleInstall(url, item ? item.addonid : '', item ? item.repo : '', false, apiUrl);
      return;
    }

    const rbBtn = e.target.closest('[data-modal-rollback]');
    if (rbBtn && modalContext) {
      const item = findItemForModal(modalContext.type, modalContext.id);
      if (!item || !item.addonid) return;
      runWithBusy(async () => {
        const res = await MNBridge.send('restoreBackup', { addonid: item.addonid, backupName: rbBtn.dataset.modalRollback });
        marketState = res.snapshot;
        $('mnpm-modal').hidden = true;
        renderAll();
        showBanner(`已回滚至备份版本 v${res.action.version}，重启 MarginNote 后生效`, 'warn');
      });
      return;
    }

    const ignBtn = e.target.closest('[data-modal-ignore]');
    if (ignBtn) {
      runWithBusy(async () => {
        marketState = await MNBridge.send('ignoreVersion', { key: ignBtn.dataset.key, version: ignBtn.dataset.modalIgnore });
        renderAll();
        showBanner(`已忽略 v${ignBtn.dataset.modalIgnore} 更新提醒`);
      });
      return;
    }

    if (e.target.id === 'btn-regenerate-catalog' && modalContext && modalContext.mode === 'export-catalog') {
      modalContext.catalogName = $('catalog-export-name').value.trim();
      modalContext.catalogAuthor = $('catalog-export-author').value.trim();
      runWithBusy(async () => {
        const res = await MNBridge.send('exportCatalogJson', {
          name: modalContext.catalogName,
          author: modalContext.catalogAuthor
        });
        modalContext.exportJson = res.json || '';
        modalContext.exportCount = res.count || 0;
        renderModalContent();
        showBanner(`已重新生成 plugins.json（共 ${res.count || 0} 个插件）`);
      });
      return;
    }

    if (e.target.id === 'btn-copy-catalog-json') {
      const box = $('catalog-export-textarea');
      if (!box) return;
      (navigator.clipboard && navigator.clipboard.writeText ? navigator.clipboard.writeText(box.value) : Promise.reject())
        .then(() => showBanner('plugins.json 已复制到剪贴板'))
        .catch(() => { box.select(); showBanner('已全选 plugins.json，请手动复制'); });
      return;
    }

    if (e.target.id === 'btn-save-catalog') {
      runWithBusy(async () => {
        await MNBridge.send('saveCatalogFile', { json: $('catalog-export-textarea').value });
        showBanner('已请求系统保存，请选择文件位置');
      });
      return;
    }

    if (e.target.id === 'modal-save-manage' && modalContext) {
      const item = findItemForModal(modalContext.type, modalContext.id);
      if (!item) return;
      const key = item.addonid || item.key;
      const note = $('modal-note-input').value;
      const groupId = $('modal-group-select').value;
      const bindEl = $('modal-bind-repo');
      const channelEl = $('modal-channel-select');
      runWithBusy(async () => {
        await MNBridge.send('saveNote', { key, note });
        await MNBridge.send('assignGroup', { key, groupId });
        if (bindEl && item.addonid && bindEl.value.trim() !== (item.repo || '')) {
          await MNBridge.send('bindLocalAddon', { addonid: item.addonid, repo: bindEl.value.trim() });
        }
        if (channelEl && item.repo) {
          await MNBridge.send('updateRepoConfig', { repo: item.repo, channel: channelEl.value });
        }
        await refreshState();
        showBanner('插件管理设置已保存');
      });
    }
  });
}

try {
  bindEvents();
  selectTab('installed');
  window.__MNPM_REFRESH__ = () => refreshState().catch(() => {});
  refreshState().catch(err => showBanner('初始化失败：' + String((err && err.message) || err), 'error'));
  window.__MNPM_READY__ = true;
} catch (error) {
  showBanner('插件市场页面初始化失败：' + String((error && error.message) || error), 'error');
}
