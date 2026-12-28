// 조건 판정과 가격 계산 (네트워크·파일 접근 없음)
const city = {
  HND:'도쿄 하네다',KIX:'오사카',UKB:'고베',FUK:'후쿠오카',CTS:'삿포로',NGO:'나고야',OKA:'오키나와',
  KMJ:'구마모토',KOJ:'가고시마',OIT:'오이타',KMI:'미야자키',NGS:'나가사키',HSG:'사가',KKJ:'기타큐슈',HIJ:'히로시마',
  OKJ:'오카야마',YGJ:'요나고',TAK:'다카마쓰',MYJ:'마쓰야마',TKS:'도쿠시마',FSZ:'시즈오카',KMQ:'고마쓰',SDJ:'센다이',
  AOJ:'아오모리',HKD:'하코다테',KIJ:'니가타',IBR:'이바라키',ISG:'이시가키',SHI:'미야코지마',
  // 지금은 정기 직항이 확인되지 않은 곳. 한 달에 한 번만 새로 생겼는지 본다
  AKJ:'아사히카와',UBJ:'야마구치 우베',TOY:'도야마',FKS:'후쿠시마',KCZ:'고치',AXT:'아키타'
};
export const BIG = ['HND','KIX','FUK','CTS','NGO','OKA'];
export const CITY = city;
export const ROUTES = [
  ...Object.keys(city).filter(to => to !== 'HND').map(to => ({ from:'ICN', to })),
  { from:'GMP', to:'HND' }, { from:'GMP', to:'KIX' }, { from:'GMP', to:'NGO' }
].map(r => ({ ...r, key:`${r.from}-${r.to}`, city:city[r.to], big:BIG.includes(r.to) }));

export const DEFAULTS = {
  apiKey:'', targetPrice:200000, targetFUK:260000, targetKIX:260000, targetHND:300000, discountPct:25, bagFee:60000,
  excludeAirlines:[],                 // 타지 않을 항공사 코드 (예: MM = 피치항공)
  days:[4,5,6],                       // 출발 요일: 목 금 토
  depFrom:7, depTo:13, arrFrom:9, arrTo:16,
  dailySearches:6, monthlyLimit:240, ntfyTopic:''
};
const FULL_SERVICE = new Set(['KE','OZ','JL','NH']);
export const AIRLINE = { KE:'대한항공',OZ:'아시아나항공',JL:'일본항공',NH:'전일본공수',LJ:'진에어',TW:'트리니티항공(옛 티웨이)','7C':'제주항공',
  BX:'에어부산',RS:'에어서울',ZE:'이스타항공',YP:'에어프레미아',RF:'에어로케이',MM:'피치항공',ZG:'집에어' };

export const dow = d => new Date(d + 'T00:00:00Z').getUTCDay();
export const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
export function median(a) {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y), m = s.length >> 1;
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
}
// API는 "그 시각이 시작하는 시간대"를 받으므로 13시까지면 12를 보낸다
export const timesParam = c => [c.depFrom, c.depTo - 1, c.arrFrom, c.arrTo - 1].join(',');

// 조건 시간대에 직항이 없는 도시는 이 시간대로 다시 본다 (출발 시작 시각 이후 전부)
export const relax = c => ({ ...c, depTo:24, arrFrom:0, arrTo:24 });

export const pickDates = (prices, c, today) => (prices || [])
  .filter(p => Number(p.price) > 0 && p.outbound_date > today && c.days.includes(dow(p.outbound_date))
    && p.return_date === addDays(p.outbound_date, 3))
  .map(p => ({ out:p.outbound_date, ret:p.return_date, price:Number(p.price) }));

const mins = t => { const [h, m] = t.slice(11, 16).split(':').map(Number); return h * 60 + m; };
export function pickFlight(res, c, out) {
  const ok = [];
  for (const o of [...(res.best_flights || []), ...(res.other_flights || [])]) {
    if (o.flights?.length !== 1 || !(o.price > 0)) continue;      // 직항만
    const f = o.flights[0], dep = f.departure_airport.time, arr = f.arrival_airport.time;
    if (dep.slice(0, 10) !== out || arr.slice(0, 10) !== out) continue;
    if (mins(dep) < c.depFrom * 60 || mins(dep) > c.depTo * 60) continue;
    if (mins(arr) < c.arrFrom * 60 || mins(arr) > c.arrTo * 60) continue;
    const code = String(f.flight_number || '').split(' ')[0];
    if (c.excludeAirlines?.includes(code)) continue;
    const ext = (o.extensions || []).join(' ').toLowerCase();
    const extra = /bag/.test(ext) && /(fee|not included)/.test(ext);
    const included = FULL_SERVICE.has(code) && !extra;
    ok.push({ token:o.departure_token, fare:o.price, total:o.price + (included ? 0 : c.bagFee), bagIncluded:included,
      airline:AIRLINE[code] || f.airline, flight:f.flight_number, dep:dep.slice(11, 16), arr:arr.slice(11, 16) });
  }
  return ok.sort((a, b) => a.total - b.total)[0] || null;
}
export function pickReturn(res) {
  const a = [...(res.best_flights || []), ...(res.other_flights || [])].filter(o => o.price > 0 && o.booking_token && o.flights?.length === 1);
  return a.sort((x, y) => x.price - y.price || y.flights[0].departure_airport.time.localeCompare(x.flights[0].departure_airport.time))[0] || null;
}
// 여행사는 버리고 항공사가 직접 파는 가격만 쓴다. 공식 판매가 없으면 null
export function officialPrice(res, flight, c) {
  const a = (res.booking_options || []).map(o => o.together).filter(o => o?.airline === true && o.price > 0).sort((x, y) => x.price - y.price)[0];
  if (!a) return null;
  const bag = (a.baggage_prices || []).join(' ').toLowerCase();
  const included = /checked bag[^,]*free|free checked/.test(bag) || (flight.bagIncluded && !/checked bag/.test(bag));
  const { token, ...f } = flight;
  return { ...f, official:true, seller:a.book_with, fare:a.price, bagIncluded:included, total:a.price + (included ? 0 : c.bagFee) };
}
// 할인율은 항공료끼리 비교하고, 목표가는 수하물 포함 총액과 비교한다
export const targetFor = (to, c) => c['target' + to] ?? c.targetPrice;
// 성수기는 성수기끼리: 출발일 앞뒤 4주의 중간값. 날짜가 너무 적으면 전체로 비교한다
export function seasonMedian(dates, out) {
  const near = dates.filter(d => Math.abs(Date.parse(d.out) - Date.parse(out)) <= 28 * 864e5);
  return median((near.length >= 6 ? near : dates).map(d => d.price));
}
export function judge(fare, total, med, target, c) {
  const pct = med ? Math.round((1 - fare / med) * 100) : 0;
  return { pct, deal: total <= target || (c.discountPct > 0 && pct >= c.discountPct) };
}
export function buildList(state, c, today) {
  const list = [];
  for (const r of ROUTES) {
    const s = state.routes[r.key]; if (!s) continue;
    const dates = pickDates(s.prices, c, today), target = targetFor(r.to, c);
    for (const d of dates) {
      const id = `${r.key}|${d.out}`, chk = state.checked[id];
      const fresh = chk && chk.at >= s.at && (!chk.flight || chk.flight.official) ? chk : null;
      if (fresh && !fresh.flight) continue;                        // 재확인에서 조건 탈락
      const med = seasonMedian(dates, d.out);
      const fare = fresh ? fresh.flight.fare : d.price;
      const total = fresh ? fresh.flight.total : d.price + c.bagFee;
      list.push({ id, ...r, out:d.out, ret:d.ret, fare, total, target, median:med, ...judge(fare, total, med, target, c),
        flight:fresh?.flight || null, relaxed:!!s.relaxed, at:fresh?.at || s.at });
    }
  }
  return list.sort((a, b) => a.total - b.total || a.out.localeCompare(b.out));
}
