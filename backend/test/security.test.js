import { test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { networkKey } from '../src/ip-key.js';

test('IPv6 addresses share a network key and mapped IPv4 matches IPv4', () => {
  assert.equal(networkKey('2001:db8:abcd:1201::1'), networkKey('2001:db8:abcd:12ff::2'));
  assert.notEqual(networkKey('2001:db8:abcd:1201::1'), networkKey('2001:db8:abcd:1301::1'));
  assert.equal(networkKey('::ffff:127.0.0.1'), networkKey('127.0.0.1'));
  assert.equal(networkKey('::1'), networkKey('0:0:0:0:0:0:0:1'));
});

test('rate limits can be exercised in tests and routes have separate buckets', async () => {
  const origin = 'http://127.0.0.1:5173';
  const app = createApp({}, { environment: 'test', testRateLimits: true, origin }, {}, { razorpayClient: null });
  const post = path => request(app).post('/api/auth/' + path).set('Origin', origin).send({});
  for (let n = 0; n < 10; n++) assert.equal((await post('login')).status, 400);
  assert.equal((await post('login')).status, 429);
  assert.equal((await post('reset')).status, 400);
  for (let n = 0; n < 19; n++) assert.equal((await post('reset')).status, 400);
  assert.equal((await post('reset')).status, 429);
});
