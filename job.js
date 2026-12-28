// GitHub에서 하루 한 번 실행: 가격 조회 → 휴대폰 알림 → 보기 전용 페이지 만들기
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULTS } from './core.js';
import { emptyState, scan, searchesLeft, serpApi, todayKR } from './scanner.js';
import { makeView } from './view.js';

const root = path.dirname(fileURLToPath(import.meta.url));
const won = n => n.toLocaleString('ko-KR') + '원', md = d => `${+d.slice(5, 7)}/${+d.slice(8)}`;
export const message = x => ({ title:`${x.from === 'GMP' ? '김포' : '인천'}-${x.city} ${won(x.total)}`,
  message:`${md(x.out)}~${md(x.ret)} 3박 4일\n${x.flight.airline} ${x.flight.dep} 출발, 오는 편 ${x.flight.back}\n항공사 공식 가격, ${x.flight.bagIncluded ? '수하물 포함' : '수하물 예상액 포함'}`,
  click:'https://www.google.com/travel/flights?hl=ko&curr=KRW&q=' + encodeURIComponent(`Flights to ${x.to} from ${x.from} on ${x.out} through ${x.ret}`), tags:['airplane'] });
async function ntfy(topic, m) {
  const r = await fetch('https://ntfy.sh', { method:'POST', body:JSON.stringify({ topic, ...m }), signal:AbortSignal.timeout(15000) }).catch(() => null);
  if (!r?.ok) throw new Error('휴대폰 알림을 보내지 못했어요. 다음 조회 때 다시 보내요.');
}
export async function runJob({ apiKey, topic, stateFile, outDir, api = serpApi, left = searchesLeft, send = ntfy, now = Date.now(), test = false }) {
  const config = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(path.join(root, 'settings.json'), 'utf8')), apiKey, ntfyTopic:topic };
  let state = emptyState();
  if (fs.existsSync(stateFile)) state = { ...state, ...JSON.parse(fs.readFileSync(stateFile, 'utf8')) };
  if (test) await send(topic, { title:'일본 특가 알림', message:'알림이 잘 도착했어요.', tags:['airplane'] });
  await scan({ state, config, api, now, remaining:await left(apiKey), notify:topic ? x => send(topic, message(x)) : async () => {} });
  fs.mkdirSync(path.dirname(stateFile), { recursive:true }); fs.writeFileSync(stateFile, JSON.stringify(state));
  fs.mkdirSync(outDir, { recursive:true });
  fs.writeFileSync(path.join(outDir, 'data.json'), JSON.stringify(makeView(state, config, todayKR(now))));
  fs.writeFileSync(path.join(outDir, 'index.html'), fs.readFileSync(path.join(root, 'public/index.html'), 'utf8')
    .replace('<title>', '<meta name="robots" content="noindex"><script>window.STATIC=true</script><title>'));
  return state;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { SERPAPI_KEY, NTFY_TOPIC, TEST_ALERT } = process.env;
  if (!SERPAPI_KEY) { console.error('SERPAPI_KEY 비밀값이 없어요.'); process.exit(1); }
  const s = await runJob({ apiKey:SERPAPI_KEY, topic:NTFY_TOPIC || '', stateFile:path.join(root, 'state/state.json'), outDir:path.join(root, 'site'), test:TEST_ALERT === 'true' && !!NTFY_TOPIC });
  if (s.lastError) console.log('::warning::' + s.lastError);
}
