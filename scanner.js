import { ROUTES, addDays, buildList, officialPrice, pickDates, pickFlight, pickReturn, relax, timesParam } from './core.js';

export const emptyState = () => ({ routes:{}, checked:{}, notified:{}, usage:{ month:'', count:0 }, lastRun:0, lastError:'' });
// 한국 날짜 기준
export const todayKR = (now = Date.now()) => new Date(now + 9 * 36e5).toISOString().slice(0, 10);

export async function serpApi(params, key) {
  const q = new URLSearchParams({ ...params, api_key:key });
  let r;
  try { r = await fetch('https://serpapi.com/search.json?' + q, { signal:AbortSignal.timeout(60000) }); }
  catch { throw new Error('항공권 서버에 연결하지 못했어요. 인터넷 연결을 확인해 주세요.'); }
  const j = await r.json().catch(() => ({}));
  if (r.status === 401) throw new Error('API 키가 올바르지 않아요. 설정에서 다시 확인해 주세요.');
  if (r.status === 429) throw new Error('이번 달 또는 이번 시간의 조회 한도를 다 썼어요.');
  if (j.error && /hasn't returned any results/i.test(j.error)) return {};   // 운항 없음
  if (!r.ok || j.error) throw new Error('항공권 조회 실패: ' + String(j.error || r.status).replaceAll(key, '***'));
  return j;
}

// 이번 결제 주기에 남은 횟수. 이 조회는 횟수를 쓰지 않는다
export async function searchesLeft(key) {
  try {
    const r = await fetch('https://serpapi.com/account.json?' + new URLSearchParams({ api_key:key }), { signal:AbortSignal.timeout(20000) });
    const n = (await r.json()).total_searches_left; return Number.isFinite(n) ? n : null;
  } catch { return null; }
}
const FILL_MAX = 60;                                                // 첫 채우기 한 번에 쓰는 최대 횟수

export async function scan({ state, config:c, api, notify, remaining = null, now = Date.now(), save = () => {} }) {
  const today = todayKR(now), month = today.slice(0, 7);
  if (state.usage.month !== month) state.usage = { month, count:0 };
  state.lastRun = now; state.lastError = '';
  const quota = remaining ?? c.monthlyLimit - state.usage.count;
  const isFresh = r => { const s = state.routes[r.key]; return !s || (!s.prices.length && s.relaxed === undefined); };
  const fresh = ROUTES.filter(isFresh);              // 한 번도 안 본 노선은 한꺼번에 채운다
  let left = Math.min(fresh.length ? Math.min(FILL_MAX, Math.max(c.dailySearches, fresh.length + 12)) : c.dailySearches, quota);
  state.left = quota;
  if (left <= 0) { state.lastError = '이번 달 조회 한도를 다 써서 다음 달에 다시 시작해요.'; save(); return []; }
  const call = p => { left--; state.left--; state.usage.count++; return api({ gl:'kr', hl:'en', currency:'KRW', type:1, stops:1, ...(c.excludeAirlines?.length ? { exclude_airlines:c.excludeAirlines.join(',') } : {}), ...p }, c.apiKey); };
  const alerts = [];
  try {
    // 1) 가장 오래전에 본 노선부터. 재확인에 3회(가는 편, 오는 편, 판매처)를 남긴다
    const CHECK = 3, reserve = left <= CHECK ? 0 : fresh.length && left > 12 ? 12 : CHECK;
    const due = r => { const s = state.routes[r.key]; return isFresh(r) || s.prices.length || now - s.at >= 30 * 864e5; };
    const queue = ROUTES.filter(due).sort((a, b) => isFresh(b) - isFresh(a) || (state.routes[a.key]?.at || 0) - (state.routes[b.key]?.at || 0) || a.big - b.big);
    const look = async (r, cc) => pickDates((await call({ engine:'google_flights_calendar', departure_id:r.from, arrival_id:r.to, round_trip_days:3,
      date_range_start:addDays(today, 1), date_range_end:addDays(today, 180), outbound_times:timesParam(cc) })).prices, c, today);
    const scanRoute = async r => {
      const old = state.routes[r.key], known = old?.relaxed && now - (old.strictAt || 0) < 30 * 864e5;
      let relaxed = !!known, dates = await look(r, known ? relax(c) : c);
      if (!dates.length && !known) { if (left <= 0) return; relaxed = true; dates = await look(r, relax(c)); }
      state.routes[r.key] = { at:now, relaxed:relaxed && dates.length > 0, strictAt:known ? old.strictAt : now,
        prices:dates.map(d => ({ outbound_date:d.out, return_date:d.ret, price:d.price })) };
      save();
    };
    const fill = async keep => {                                     // 네 노선씩 동시에
      while (queue.length && left > keep) {
        const res = await Promise.allSettled(queue.splice(0, Math.min(4, left - keep)).map(scanRoute));
        const bad = res.find(x => x.status === 'rejected'); if (bad) throw bad.reason;
      }
    };
    await fill(reserve);
    // 2) 싸 보이는 날짜를 실제 항공편과 항공사 공식 가격으로 재확인. 이미 알린 가격보다 5% 이상 싸야 다시 본다
    const isNew = x => !state.notified[x.id] || x.total <= state.notified[x.id] * 0.95;
    const cands = buildList(state, c, today).filter(x => !x.flight && isNew(x) && (x.deal || x.fare <= x.target))   // 수하물이 포함된 운임일 수도 있어 항공료만 기준 이하인 것도 확인한다
     
      .sort((a, b) => (b.total <= b.target) - (a.total <= a.target) || b.pct - a.pct || a.total - b.total);
    const seen = new Set(); let checks = Math.floor(Math.max(reserve, 0) / CHECK);
    for (const x of cands) {
      if (left < CHECK || checks <= 0) break;
      if (seen.has(x.key)) continue; seen.add(x.key); checks--;
      const cc = x.relaxed ? relax(c) : c, q = { engine:'google_flights', departure_id:x.from, arrival_id:x.to,
        outbound_date:x.out, return_date:x.ret, outbound_times:timesParam(cc) };
      let flight = null;
      const go = pickFlight(await call(q), cc, x.out);
      const back = go?.token && pickReturn(await call({ ...q, departure_token:go.token }));
      if (back) {
        flight = officialPrice(await call({ ...q, booking_token:back.booking_token }), go, c);
        if (flight) flight.back = back.flights[0].departure_airport.time.slice(11, 16);
      }
      state.checked[x.id] = { at:now, flight };
      save();
    }
    // 지난번에 보내지 못한 알림도 여기서 다시 보낸다
    for (const y of buildList(state, c, today).filter(y => y.flight && y.deal && isNew(y))) {
      await notify(y); state.notified[y.id] = y.total; alerts.push(y); save();
    }
    await fill(0);                                                   // 확인할 특가가 없으면 남은 횟수로 노선을 더 본다
  } catch (e) { state.lastError = e.message; }
  for (const k of ['checked', 'notified']) for (const id in state[k]) if (id.split('|')[1] < today) delete state[k][id];
  save();
  return alerts;
}
