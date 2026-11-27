import { marked } from 'marked';

const ALLOWED_TAGS = new Set([
  'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
  'P', 'BR', 'HR', 'BLOCKQUOTE', 'PRE', 'CODE',
  'UL', 'OL', 'LI', 'STRONG', 'EM', 'DEL', 'B', 'I',
  'A', 'IMG', 'TABLE', 'THEAD', 'TBODY', 'TR', 'TH', 'TD', 'DETAILS', 'SUMMARY'
]);

function resolveRelativeUrl(rawUrl, repo, branch) {
  const url = String(rawUrl || '').trim();
  if (!url) return '';
  if (/^https?:\/\//i.test(url)) return url;
  if (/^data:image\/(png|jpe?g|gif|webp|svg\+xml);base64,/i.test(url)) return url;
  if (!repo || /^[a-z]+:/i.test(url) || url.startsWith('#')) return '';
  const cleanPath = url.replace(/^\.\//, '').replace(/^\/+/, '');
  return `https://raw.githubusercontent.com/${repo}/${encodeURIComponent(branch || 'main')}/${cleanPath}`;
}

export function renderSafeMarkdown(markdownText, options = {}) {
  const source = String(markdownText || '').trim();
  if (!source) return '<p class="mnpm-muted">暂无内容</p>';

  const html = marked.parse(source, { gfm: true, breaks: true });
  const parser = new DOMParser();
  const doc = parser.parseFromString(`<div>${html}</div>`, 'text/html');
  const root = doc.body.firstElementChild;
  if (!root) return '';

  const walk = (node) => {
    const children = Array.from(node.childNodes);
    for (const child of children) {
      if (child.nodeType === 3) continue;
      if (child.nodeType !== 1) {
        child.remove();
        continue;
      }
      const tag = child.tagName.toUpperCase();
      if (!ALLOWED_TAGS.has(tag)) {
        if (['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'FORM'].includes(tag)) {
          child.remove();
        } else {
          // 保留非危险未知标签的文本内容，移除标签壳。
          const frag = doc.createDocumentFragment();
          walk(child);
          while (child.firstChild) frag.appendChild(child.firstChild);
          child.replaceWith(frag);
        }
        continue;
      }

      // 清除全部事件属性与危险链接。
      for (const attr of Array.from(child.attributes)) {
        const name = attr.name.toLowerCase();
        if (name.startsWith('on') || name === 'style' || name === 'srcdoc') {
          child.removeAttribute(attr.name);
        }
      }

      if (tag === 'A') {
        const href = child.getAttribute('href') || '';
        if (/^https?:\/\//i.test(href)) {
          child.setAttribute('data-external-href', href);
          child.setAttribute('href', href);
          child.setAttribute('rel', 'noopener noreferrer');
        } else {
          child.removeAttribute('href');
        }
      }

      if (tag === 'IMG') {
        const resolved = resolveRelativeUrl(child.getAttribute('src') || '', options.repo, options.branch);
        if (resolved && (/^https:\/\//i.test(resolved) || /^data:image\//i.test(resolved))) {
          child.setAttribute('src', resolved);
          child.setAttribute('loading', 'lazy');
        } else {
          child.remove();
          continue;
        }
      }

      walk(child);
    }
  };

  walk(root);
  return root.innerHTML;
}
