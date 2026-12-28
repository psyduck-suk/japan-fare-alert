import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS as C, dow, pickDates, pickFlight, timesParam, ROUTES, seasonMedian, judge, officialPrice, targetFor } from '../core.js';
import { emptyState, scan } from '../scanner.js';
import { demoApi } from '../demo.js';

const D = '2027-01-15'; // 금요일
const fl = (dep, arr, o = {}) => ({ price:o.price || 100000, extensions:o.ext || [], flights:Array(o.legs || 1).fill({ airline:'x', flight_number:o.no || 'LJ 201',
  departure_airport:{ time:`${D} ${dep}` }, arrival_airport:{ time:`${D} ${arr}` } }) });
const pick = f => pickFlight({ best_flights:[f] }, C, D);

test('목금토 출발 3박 4일만 남긴다', () => {
  const p = ['2027-01-13','2027-01-14','2027-01-15','2027-01-16','2027-01-17'].map(d => ({ outbound_date:d, return_date:new Date(Date.parse(d) + 3 * 864e5).toISOString().slice(0, 10), price:1 }));
  assert.deepEqual(pickDates(p, C, '2027-01-01').map(x => dow(x.out)), [4, 5, 6]);
  assert.equal(pickDates([{ outbound_date:D, return_date:'2027-01-19', price:1 }], C, '2027-01-01').length, 0);
});
test('시간 경계', () => {
  assert.equal(timesParam(C), '7,12,9,15');
  assert.ok(pick(fl('07:00', '09:00'))); assert.ok(pick(fl('13:00', '16:00')));
  assert.equal(pick(fl('06:55', '09:00')), null); assert.equal(pick(fl('13:05', '15:00')), null);
  assert.equal(pick(fl('07:00', '08:55')), null); assert.equal(pick(fl('13:00', '16:05')), null);
});
test('직항만, 수하물 비용 반영', () => {
  assert.equal(pick(fl('09:00', '11:00', { legs:2 })), null);
  assert.equal(pick(fl('09:00', '11:00')).total, 100000 + C.bagFee);
  assert.equal(pick(fl('09:00', '11:00', { no:'KE 787' })).total, 100000);
  assert.equal(pick(fl('09:00', '11:00', { no:'KE 787', ext:['Checked baggage for a fee'] })).total, 100000 + C.bagFee);
});
test('조회 한도를 지키고 노선을 돌아가며 보고 같은 특가를 반복해 알리지 않는다', async () => {
  const state = emptyState(), sent = []; let calls = 0;
  const api = p => { calls++; return demoApi(p); }, now = Date.parse('2027-01-02T00:00:00Z');
  const per = [];
  for (let i = 0; i < 6; i++) { const b = calls; await scan({ state, config:C, api, notify:async x => sent.push(x), now:now + i * 864e5 }); per.push(calls - b); }
  assert.equal(Object.keys(state.routes).length, ROUTES.length);
  assert.ok(per[0] <= 60); assert.ok(per.slice(1).every(n => n <= C.dailySearches), per.join()); assert.equal(state.usage.count, calls);
  assert.ok(sent.length > 0); assert.equal(new Set(sent.map(x => x.id)).size, sent.length);
  state.usage.count = C.monthlyLimit; const n = calls;
  await scan({ state, config:C, api, notify:async () => {}, now:now + 7 * 864e5 }); assert.equal(calls, n);
});
test('도쿄는 김포-하네다만', () => {
  assert.deepEqual(ROUTES.filter(r => ['HND', 'NRT'].includes(r.to)).map(r => r.key), ['GMP-HND']);
});
test('성수기는 성수기끼리 비교하고 도시별 금액을 쓴다', () => {
  const mk = (m, price) => [1, 2, 8, 9, 15, 16, 22, 23].map(d => ({ out:`2027-${m}-${String(d).padStart(2, '0')}`, price }));
  const dates = [...mk('01', 300000), ...mk('05', 150000)];
  assert.equal(seasonMedian(dates, '2027-01-15'), 300000); assert.equal(seasonMedian(dates, '2027-05-15'), 150000);
  assert.equal(judge(200000, 260000, 210000, targetFor('FUK', C), C).deal, true);
  assert.equal(judge(200000, 260000, 210000, targetFor('KMJ', C), C).deal, false);
  assert.equal(judge(220000, 280000, 300000, targetFor('KMJ', C), C).deal, true);
});
test('처음엔 전 노선을 채우고, 직항 없는 곳은 한 달 뒤에만 다시 본다', async () => {
  const state = emptyState(), asked = [], now = Date.parse('2027-01-02T00:00:00Z');
  const api = p => { if (p.engine === 'google_flights_calendar') asked.push(p.arrival_id); return p.arrival_id === 'AKJ' ? {} : demoApi(p); };
  const run = d => scan({ state, config:C, api, notify:async () => {}, now:now + d * 864e5 });
  for (let i = 0; i < 20; i++) await run(i);
  assert.equal(Object.keys(state.routes).length, ROUTES.length);
  assert.equal(asked.filter(x => x === 'AKJ').length, 2);   // 원하는 시간대 한 번, 전체 시간대 한 번
  const n = asked.length; await scan({ state, config:C, api, notify:async () => {}, remaining:0, now:now + 21 * 864e5 }); assert.equal(asked.length, n);
});
test('여행사 가격은 버리고 항공사 공식 가격만 쓴다', () => {
  const f = { fare:1, total:1, bagIncluded:false, token:'t' }, ota = { together:{ book_with:'Agoda', price:100 } };
  assert.equal(officialPrice({ booking_options:[ota] }, f, C), null);
  const r = officialPrice({ booking_options:[ota, { together:{ book_with:'Jeju Air', airline:true, price:200, baggage_prices:['1 free carry-on'] } }] }, f, C);
  assert.equal(r.fare, 200); assert.equal(r.total, 200 + C.bagFee); assert.equal(r.token, undefined);
  assert.equal(officialPrice({ booking_options:[{ together:{ book_with:'KE', airline:true, price:200, baggage_prices:['1 free carry-on', '1st checked bag free'] } }] }, f, C).total, 200);
});
test('시간대 밖 직항만 있는 도시는 시간대를 넓혀 보여준다', async () => {
  const state = emptyState(), sent = [];
  const api = async p => { if (p.arrival_id !== 'MYJ') return {}; return p.engine === 'google_flights_calendar' && p.outbound_times === timesParam(C) ? {} : demoApi(p); };
  await scan({ state, config:{ ...C, dailySearches:100 }, api, notify:async x => sent.push(x), now:Date.parse('2027-01-02T00:00:00Z') });
  assert.equal(state.routes['ICN-MYJ'].relaxed, true); assert.ok(state.routes['ICN-MYJ'].prices.length);
  assert.ok(sent.every(x => x.flight.official && x.flight.seller === '예시 항공사'));
});
test('할인율 0이면 금액 기준으로만 알린다', () => {
  const c = { ...C, discountPct:0 };
  assert.equal(judge(240000, 300000, 500000, 300000, c).deal, true); assert.equal(judge(240001, 300001, 900000, 300000, c).deal, false);
});
test('제외한 항공사는 검색과 결과에서 모두 뺀다', async () => {
  const c = { ...C, excludeAirlines:['MM'] }, asked = [];
  assert.equal(pickFlight({ best_flights:[fl('11:25', '13:10', { no:'MM 736' })] }, c, D), null);
  assert.equal(pickFlight({ best_flights:[fl('11:25', '13:10', { no:'MM 736' }), fl('09:00', '11:00', { price:200000 })] }, c, D).fare, 200000);
  await scan({ state:emptyState(), config:c, api:async p => { asked.push(p.exclude_airlines); return {}; }, notify:async () => {}, now:Date.parse('2027-01-02T00:00:00Z') });
  assert.ok(asked.length && asked.every(x => x === 'MM'));
});
