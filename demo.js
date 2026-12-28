// 화면 미리보기용 예시 응답. 실제 가격이 아니다.
import { addDays } from './core.js';
const h = s => { let x = 7; for (const c of s) x = (x * 31 + c.charCodeAt(0)) >>> 0; return x; };
const base = { FUK:190000, KIX:240000, NRT:270000, HND:320000, CTS:330000, OKA:290000 };
export async function demoApi(p) {
  const price = d => { const b = base[p.arrival_id] || 230000, n = h(p.arrival_id + d) % 100;
    return Math.round(b * (n < 6 ? .55 + n / 100 : .85 + n / 250) / 100) * 100; };
  if (p.engine === 'google_flights_calendar') {
    const prices = [];
    for (let d = p.date_range_start; d <= p.date_range_end; d = addDays(d, 1)) prices.push({ outbound_date:d, return_date:addDays(d, 3), price:price(d) });
    return { prices };
  }
  if (p.booking_token) return { booking_options:[{ together:{ book_with:'예시 여행사', price:1000 } }, { together:{ book_with:'예시 항공사', airline:true, price:price(p.outbound_date), baggage_prices:['1 free carry-on'] } }] };
  if (p.departure_token) return { best_flights:[{ price:price(p.outbound_date), booking_token:'b', flights:[{ departure_airport:{ time:`${p.return_date} 14:30` } }] }] };
  const n = h(p.arrival_id + p.outbound_date), hr = 8 + n % 4, two = x => String(x).padStart(2, '0');
  const [code, name] = [['LJ','Jin Air'],['7C','Jeju Air'],['KE','Korean Air'],['TW',"T'way Air"]][n % 4];
  return { best_flights:[{ departure_token:'d', price:price(p.outbound_date), extensions:code === 'KE' ? [] : ['Checked baggage for a fee'],
    flights:[{ airline:name, flight_number:`${code} ${200 + n % 90}`, departure_airport:{ time:`${p.outbound_date} ${two(hr)}:20` },
      arrival_airport:{ time:`${p.outbound_date} ${two(hr + 1)}:55` } }] }] };
}
