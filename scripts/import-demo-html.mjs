// npm run import:demo-html -- <folder> — copy the original artifact pages (other sessions,
// 2026-11-27~29) into public/demo-html/ unchanged except for one guard script at the top of
// <head> (D-86). The guard keeps every page in its own simulation:
// - fetch/XMLHttpRequest/WebSocket/sendBeacon to another origin or to the Historian API paths fail,
//   so the pages fall back to their simulated values;
// - the saved Historian connection (localStorage dcsPoc.*) is removed on every load;
// - the "Historian 연결" button, menu entry and dialog (with the login-token copy snippet) are hidden
//   and the dialog cannot be opened.
// One repair: in 07 and 08 the CSV copy code has a real line break inside a string literal
// (rows.join('<newline>')), a syntax error that stops the whole 3D app from starting. It is written
// back as the escape '\n' it was meant to be.
// The files list below is the single source of the page names; config/screens/HTM-*.json refer to
// the output names.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(root, 'public/demo-html');

export const PAGES = [
  ['01-equipment-comm-monitor.html', 'comm-monitor.html'],
  ['02-ax-analytics-calender.html', 'ax-analytics-calender.html'],
  ['03-tag-meta-setup-guide.html', 'tag-meta-setup-guide.html'],
  ['04-historian-collector-architecture.html', 'collector-architecture.html'],
  ['05-ai-proactive-investigation.html', 'ai-proactive-investigation.html'],
  ['06-ax-qna.html', 'ax-qna.html'],
  ['07-calender-live-twin-mobile.html', 'calender-live-twin-mobile.html'],
  ['08-calender-live-twin.html', 'calender-live-twin.html'],
  ['09-calender-process-view.html', 'calender-process-view.html'],
  ['10-silo-process-view.html', 'silo-process-view.html'],
  ['11-calender-digital-factory.html', 'calender-digital-factory.html'],
  ['12-calender-digital-twin.html', 'calender-digital-twin.html'],
  ['13-calender-photoreal-factory.html', 'calender-photoreal-factory.html'],
  ['14-silo-hologram-view.html', 'silo-hologram-view.html']
];

export const GUARD = `<script data-ax-guard>
(() => {
  'use strict';
  // ax-prototype D-86: original draft page, real server connection disabled.
  const blocked = (u) => {
    try {
      const url = new URL(String(u && u.url ? u.url : u), location.href);
      if (url.protocol === 'data:' || url.protocol === 'blob:') return false;
      return url.origin !== location.origin || /^\\/(hist|sys)\\//.test(url.pathname);
    } catch { return true; }
  };
  const fail = () => Promise.reject(new TypeError('ax-prototype: 원본 시안의 실제 서버 연결은 꺼져 있습니다'));
  const f = window.fetch.bind(window);
  window.fetch = (input, init) => (blocked(input) ? fail() : f(input, init));
  const open = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (m, u, ...rest) {
    if (blocked(u)) throw new TypeError('ax-prototype: 실제 서버 연결은 꺼져 있습니다');
    return open.call(this, m, u, ...rest);
  };
  window.WebSocket = function () { throw new TypeError('ax-prototype: 실제 서버 연결은 꺼져 있습니다'); };
  if (navigator.sendBeacon) navigator.sendBeacon = () => false;
  try { for (const k of Object.keys(localStorage)) if (k.startsWith('dcsPoc.')) localStorage.removeItem(k); } catch { /* storage blocked */ }
  const show = HTMLDialogElement.prototype.showModal;
  HTMLDialogElement.prototype.showModal = function () { if (this.id === 'connDlg') return; return show.call(this); };
  const css = document.createElement('style');
  css.textContent = '#connDlg,#btnConn,[data-act="conn"],[data-m="conn"]{display:none!important}';
  document.documentElement.appendChild(css);
})();
</script>`;

const SRC = process.argv[2];
if (SRC) {
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });
  for (const [from, to] of PAGES) {
    const html = fs.readFileSync(path.join(SRC, from), 'utf8').replace(/\.join\('\r?\n'\)/g, ".join('\\n')");
    const at = html.search(/<head[^>]*>/i);
    if (at < 0) throw new Error(`${from}: <head> 없음`);
    const end = html.indexOf('>', at) + 1;
    fs.writeFileSync(path.join(OUT, to), html.slice(0, end) + GUARD + html.slice(end));
    console.log(`${to} ${(fs.statSync(path.join(OUT, to)).size / 1024).toFixed(0)} KB`);
  }
} else if (process.argv[1] === fileURLToPath(import.meta.url)) {
  console.error('사용법: npm run import:demo-html -- <원본 폴더>');
  process.exit(1);
}
