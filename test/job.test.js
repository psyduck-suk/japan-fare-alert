import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runJob } from '../job.js';
import { demoApi } from '../demo.js';

test('공개 파일에 키와 알림 방 이름이 없고, 실패한 알림은 다음에 다시 보낸다', async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'fare-')), sent = []; let fail = true;
  const o = { apiKey:'SECRETKEY123', topic:'secret-room-name', stateFile:path.join(d, 's/state.json'), outDir:path.join(d, 'site'), api:demoApi, left:async () => 200,
    send:async (t, m) => { if (fail) throw new Error('x'); sent.push(m); } };
  const now = Date.parse('2027-01-02T00:00:00Z');
  let s = await runJob({ ...o, now }); assert.equal(Object.keys(s.notified).length, 0); assert.equal(s.lastError, 'x');
  fail = false; s = await runJob({ ...o, now:now + 6e4 });
  assert.ok(sent.length > 0); assert.equal(Object.keys(s.notified).length, sent.length);
  assert.ok(sent.every(m => /원$/.test(m.title) && !/undefined/.test(m.message)));
  for (const f of ['s/state.json', 'site/data.json', 'site/index.html']) assert.doesNotMatch(fs.readFileSync(path.join(d, f), 'utf8'), /SECRETKEY123|secret-room-name/);
  fs.rmSync(d, { recursive:true });
});
