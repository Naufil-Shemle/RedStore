import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { transaction } from '../src/db.js';
import { deliveryAddressSchema, parse } from '../src/http.js';

test('a disconnected transaction discards its client without crashing', async () => {
  const client = new EventEmitter();
  const queries = [];
  const failure = new Error('Connection lost');
  let released;
  client.query = async sql => { queries.push(sql); };
  client.release = error => { released = error; };
  await assert.rejects(transaction({ connect: async () => client }, async () => {
    client.emit('error', failure);
    return 'unfinished';
  }), failure);
  assert.deepEqual(queries, ['BEGIN']);
  assert.equal(released, failure);
  assert.equal(client.listenerCount('error'), 0);
});

test('delivery addresses reject blanks and control characters with friendly errors', () => {
  for (const address of ['          ', '12 Test' + String.fromCharCode(0) + ' Street']) {
    assert.throws(() => parse(deliveryAddressSchema, address), error =>
      error.status === 400 && !error.message.includes('Invalid string'));
  }
  assert.equal(parse(deliveryAddressSchema, '  12 Test\nStreet  '), '12 Test Street');
});
