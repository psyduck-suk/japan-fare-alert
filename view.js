import { AIRLINE, ROUTES, buildList } from './core.js';
// 화면에 보낼 내용. 키와 알림 방 이름은 넣지 않는다
export function makeView(s, config, today) {
  const { apiKey, ntfyTopic, ...pub } = config;
  return { config:pub, excluded:(config.excludeAirlines || []).map(a => AIRLINE[a] || a), list:buildList(s, config, today), scanned:ROUTES.filter(r => s.routes[r.key]).length, total:ROUTES.length,
    none:ROUTES.filter(r => s.routes[r.key]?.prices.length === 0).map(r => (r.from === 'GMP' ? '김포-' : '') + r.city),
    left:s.left ?? null, lastRun:s.lastRun, error:s.lastError };
}
