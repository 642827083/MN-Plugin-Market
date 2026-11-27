// WebView 与原生层通信桥接，支持长报文 outbox 引用与进度事件订阅。
const pending = new Map();
const outbox = new Map();
const listeners = new Set();

window.__MNPM_BRIDGE_RECEIVE__ = function (response) {
  if (!response) return;
  const req = pending.get(response.requestId);
  if (!req) return;
  pending.delete(response.requestId);
  clearTimeout(req.timer);
  if (response.error) req.reject(new Error(response.error));
  else req.resolve(response.payload);
};

window.__MNPM_CONSUME_OUTBOX__ = function (requestId) {
  const value = outbox.get(requestId) || '';
  outbox.delete(requestId);
  return value;
};

window.__MNPM_EVENT__ = function (packet) {
  if (!packet || !packet.event) return;
  for (const fn of listeners) {
    try { fn(packet.event, packet.data); } catch (_) {}
  }
};

const LONG_COMMANDS = new Set(['checkUpdates', 'installAddon', 'addRepo', 'bindLocalAddon', 'addSource', 'fetchReadme', 'scanGitHubUser', 'importScannedRepos', 'importCatalogFile', 'inspectCatalogRepo']);

export const MNBridge = {
  onEvent(handler) {
    listeners.add(handler);
    return () => listeners.delete(handler);
  },

  async send(command, payload = {}) {
    if (window.mn && typeof window.mn.call === 'function') {
      const reply = await window.mn.call(command, payload);
      if (reply && reply.error) throw new Error(reply.error.message || reply.error.code || 'MN 通信失败');
      return reply;
    }

    const requestId = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
    const body = JSON.stringify({
      requestId,
      command,
      payload,
      token: window.__MNPM_TOKEN__
    });
    const timeoutMs = LONG_COMMANDS.has(command) ? 90000 : 18000;

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(requestId);
        outbox.delete(requestId);
        reject(new Error('请求超时，请检查网络或重新打开插件市场'));
      }, timeoutMs);

      pending.set(requestId, { resolve, reject, timer });
      const frame = document.createElement('iframe');
      frame.hidden = true;
      if (body.length > 16000) {
        outbox.set(requestId, body);
        frame.src = 'mnmarket://bridge?ref=' + encodeURIComponent(requestId) + '&token=' + encodeURIComponent(window.__MNPM_TOKEN__ || '');
      } else {
        frame.src = 'mnmarket://bridge?payload=' + encodeURIComponent(body);
      }
      document.body.appendChild(frame);
      setTimeout(() => frame.remove(), 800);
    });
  }
};
