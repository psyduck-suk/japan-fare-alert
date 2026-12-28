import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DEFAULTS } from './core.js';
import { makeView } from './view.js';
import { emptyState, scan, searchesLeft, serpApi, todayKR } from './scanner.js';
import { demoApi } from './demo.js';

const dir = path.dirname(fileURLToPath(import.meta.url)), data = process.env.DATA_DIR || path.join(dir, 'data');
const PORT = Number(process.env.PORT) || 4780, DAY = 864e5;
fs.mkdirSync(data, { recursive:true });
const load = (f, d) => { try { return { ...d, ...JSON.parse(fs.readFileSync(path.join(data, f), 'utf8')) }; } catch { return d; } };
const store = (f, v) => { const p = path.join(data, f); fs.writeFileSync(p + '.tmp', JSON.stringify(v), { mode:0o600 }); fs.renameSync(p + '.tmp', p); };
let config = load('config.json', { ...DEFAULTS }), state = load('state.json', emptyState()), busy = false;

const won = n => n.toLocaleString('ko-KR') + '원', md = d => `${+d.slice(5, 7)}/${+d.slice(8)}`;
async function push(title, body) {
  if (process.platform === 'darwin') execFile('osascript', ['-e', 'on run argv', '-e', 'display notification (item 2 of argv) with title (item 1 of argv) sound name "Glass"', '-e', 'end run', title, body], () => {});
  if (config.ntfyTopic) {
    const r = await fetch('https://ntfy.sh', { method:'POST', body:JSON.stringify({ topic:config.ntfyTopic, title, message:body, tags:['airplane'] }), signal:AbortSignal.timeout(15000) }).catch(() => null);
    if (!r?.ok) return false;
  }
  return true;
}
const notify = x => push(`${x.city} ${won(x.total)}`, `${md(x.out)}~${md(x.ret)} 3박 4일, ${x.flight.airline} ${x.flight.dep} 출발, 항공사 공식 가격. ${x.flight.bagIncluded ? '수하물 포함' : '수하물 추가 예상액 포함'}`);
async function run() {
  if (busy || !config.apiKey) return;
  busy = true;
  try { await scan({ state, config, api:serpApi, notify, remaining:await searchesLeft(config.apiKey), save:() => store('state.json', state) }); } finally { busy = false; }
}
// 잠자기에서 깨어나도 놓치지 않도록 10분마다 하루가 지났는지 본다
const tick = () => { if (Date.now() - state.lastRun >= DAY) run(); };
setInterval(tick, 6e5); tick();

let demo;
async function demoState() {
  if (!demo) { const s = emptyState(); await scan({ state:s, config:{ ...config, apiKey:'demo', dailySearches:60, monthlyLimit:999 }, api:demoApi, notify:async () => {} }); demo = s; }
  return demo;
}
async function view() {
  const isDemo = !config.apiKey, s = isDemo ? await demoState() : state, v = makeView(s, config, todayKR());
  return { ...v, config:{ ...v.config, ntfyTopic:config.ntfyTopic }, demo:isDemo, busy, hasKey:!isDemo, ...(isDemo ? { left:null, lastRun:0, error:'' } : {}) };
}
const LIMITS = { targetPrice:[0, 5e6], targetFUK:[0, 5e6], targetKIX:[0, 5e6], targetHND:[0, 5e6], discountPct:[0, 90], bagFee:[0, 1e6], depFrom:[0, 23], depTo:[1, 24], arrFrom:[0, 23], arrTo:[1, 24], dailySearches:[1, 100], monthlyLimit:[1, 100000] };
function update(b) {
  const n = { ...config };
  for (const [k, [lo, hi]] of Object.entries(LIMITS)) if (k in b) {
    const v = Number(b[k]); if (!Number.isInteger(v) || v < lo || v > hi) throw new Error('입력한 숫자를 다시 확인해 주세요.'); n[k] = v;
  }
  if (n.depFrom >= n.depTo || n.arrFrom >= n.arrTo) throw new Error('시작 시각이 끝 시각보다 빨라야 해요.');
  if (b.days) { n.days = [4, 5, 6].filter(d => b.days.includes(d)); if (!n.days.length) throw new Error('출발 요일을 하나 이상 골라 주세요.'); }
  if ('ntfyTopic' in b) { const t = String(b.ntfyTopic).trim(); if (t && !/^[\w-]{8,64}$/.test(t)) throw new Error('알림 주소는 영문, 숫자, -, _로 8자 이상 적어 주세요.'); n.ntfyTopic = t; }
  if (b.apiKey) n.apiKey = String(b.apiKey).trim();
  const redo = ['depFrom', 'depTo', 'arrFrom', 'arrTo', 'days'].some(k => String(n[k]) !== String(config[k]));
  if (redo && !busy) { state.routes = {}; state.checked = {}; }
  else if (redo) throw new Error('지금 조회 중이에요. 끝난 뒤 조건을 바꿔 주세요.');
  if (n.bagFee !== config.bagFee) state.checked = {};
  config = n; demo = null; store('config.json', config); store('state.json', state);
}
const html = path.join(dir, 'public/index.html'), hosts = [`localhost:${PORT}`, `127.0.0.1:${PORT}`];
http.createServer(async (q, r) => {
  const send = (c, v) => { r.writeHead(c, { 'content-type':'application/json; charset=utf-8', 'cache-control':'no-store' }); r.end(JSON.stringify(v)); };
  try {
    if (!hosts.includes(q.headers.host)) return send(403, { error:'forbidden' });
    if (q.method === 'GET' && q.url === '/') { r.writeHead(200, { 'content-type':'text/html; charset=utf-8' }); return r.end(fs.readFileSync(html)); }
    if (q.method === 'GET' && q.url === '/api/view') return send(200, await view());
    if (q.method !== 'POST') return send(404, { error:'not found' });
    if (q.headers['content-type'] !== 'application/json' || (q.headers.origin && !hosts.includes(q.headers.origin.replace('http://', '')))) return send(403, { error:'forbidden' });
    let raw = ''; for await (const c of q) { raw += c; if (raw.length > 1e4) return send(413, { error:'too large' }); }
    if (q.url === '/api/config') { try { update(JSON.parse(raw)); } catch (e) { return send(400, { error:e.message }); } return send(200, await view()); }
    if (q.url === '/api/scan') { if (!config.apiKey) return send(400, { error:'먼저 설정에서 API 키를 넣어 주세요.' }); run(); return send(200, await view()); }
    if (q.url === '/api/test-alert') return (await push('일본 특가 알림', '알림이 잘 도착했어요.')) ? send(200, { ok:true }) : send(502, { error:'휴대폰 알림을 보내지 못했어요.' });
    send(404, { error:'not found' });
  } catch (e) { console.error(e.message); if (!r.headersSent) send(500, { error:'문제가 생겼어요. 다시 시도해 주세요.' }); }
}).listen(PORT, '127.0.0.1', () => console.log(`http://localhost:${PORT}`));
