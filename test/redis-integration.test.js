import assert from 'node:assert/strict';
import {test} from 'node:test';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {randomBytes} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import workspace from '../api/workspace.js';
import {invoke, mockServices} from '../test-support/http.js';

const run = promisify(execFile);
const redis = async (...args) => (await run('redis-cli', ['-h','127.0.0.1','-p','6379','--raw', ...args.map(String)], {timeout: 4000})).stdout.trim();

test('real disposable Redis: cross-instance atomic session cap, TTL, corrupted budget and benchmark', {skip: process.env.TEST_LOCAL_REDIS !== '1'}, async () => {
  const services = mockServices();
  process.env.RATE_LIMIT_SECRET = randomBytes(32).toString('hex');
  const keys = new Set();
  const measurements = [];
  services.redis = async (command) => {
    for (const k of command.slice(3,5)) keys.add(k);
    const start = performance.now();
    const output = await redis(...command);
    measurements.push(performance.now()-start);
    if (!/^\d+$/.test(output)) return Response.json({error:'test Redis rejected script'});
    return Response.json({result:Number(output)});
  };
  services.supabase = async () => Response.json([{id:'synthetic',title:'test'}]);
  const second = (await import('../api/workspace.js?isolated-redis-instance')).default;
  const ticket = {title:'Synthetic request',priority:'Normal',status:'Open'};
  try {
    const results = await Promise.all(Array.from({length:24}, (_, i) => invoke(i%2 ? workspace : second,'POST',ticket,{ip:'192.0.2.'+(i+1)})));
    assert.equal(results.filter(r=>r.statusCode===201).length,20);
    assert.equal(results.filter(r=>r.statusCode===429).length,4);
    assert.equal(services.calls.length,20);
    const subject = services.commands[0][4];
    const ttl = Number(await redis('TTL',subject));
    assert.ok(ttl > 0 && ttl <= 60);
    await redis('PERSIST',subject);
    assert.equal((await invoke(workspace,'POST',ticket)).statusCode,503);
    for (const bad of ['-7', '0', '1.5', '1e2', 'other']) {
      await redis('SET',subject,bad,'EX',60);
      assert.equal((await invoke(workspace,'POST',ticket)).statusCode,503);
    }
    await redis('SET',subject,'1','EX',120);
    assert.equal((await invoke(workspace,'POST',ticket)).statusCode,503);
    assert.equal(services.calls.length,20);
    const sorted=measurements.slice().sort((a,b)=>a-b);
    const p95=sorted[Math.ceil(sorted.length*.95)-1];
    console.log('Disposable Redis CLI round-trip sample, including subprocess startup: n=%d p95=%d ms',sorted.length,Math.round(p95));
  } finally {
    if(keys.size) await redis('DEL',...keys);
    services.restore();
  }
});

