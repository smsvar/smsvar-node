'use strict';
// Tests against the mock API (test/mock_server.py, started automatically; needs python3).
// Set SMSVAR_MOCK_URL (for example http://127.0.0.1:8787/api/) to use a running mock instead.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const path = require('node:path');
const { Smsvar, SmsvarError, VERSION } = require('..');

let server = null;
let BASE = process.env.SMSVAR_MOCK_URL || '';

const freePort = () => new Promise((resolve) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
});

before(async () => {
  if (BASE) return;
  const port = await freePort();
  server = spawn('python3', [path.join(__dirname, 'mock_server.py'), String(port)], { stdio: 'ignore' });
  BASE = `http://127.0.0.1:${port}/api/`;
  for (let i = 0; i < 100; i++) {
    try { await fetch(BASE + 'getCategories'); return; } catch (e) { await new Promise((r) => setTimeout(r, 50)); }
  }
  throw new Error('mock server did not start');
});

after(() => { if (server) server.kill(); });

const client = (key = 'TESTKEY', opts = {}) => new Smsvar(key, { baseUrl: BASE, ...opts });
const lastRequest = async () => (await fetch(BASE.replace(/api\/$/, '__last'))).json();
const rejectsWith = async (promise, code) => {
  try { await promise; } catch (err) {
    assert.ok(err instanceof SmsvarError, String(err));
    assert.equal(err.code, code, err.message);
    return err;
  }
  assert.fail('expected ' + code);
};

test('platforms', async () => {
  const p = await client(null).listPlatforms();
  assert.deepEqual(p[0], { id: 3, name: 'Whatsapp' });
});

test('countries', async () => {
  const offers = await client(null).listCountries(3);
  assert.equal(offers.length, 4);
  const best = offers.find((o) => o.recommended === 1);
  assert.deepEqual([best.serviceId, best.iso2, best.stock], [1146, 'ID', 1520]);
  const kenya = offers.find((o) => o.country === 'Kenya');
  assert.deepEqual([kenya.price, kenya.stock], [20.1, 40]);
  assert.deepEqual(await client(null).listCountries(99), []);
});

test('price and options', async () => {
  assert.equal((await client(null).getPrice(1146)).price, 27.26);
  await rejectsWith(client(null).getPrice(424242), 'service_not_found');
  const o = await client().getPriceOptions(1146);
  assert.equal(o.autoPrice, 27.26);
  assert.deepEqual(o.tiers.map((t) => t.tier), [0.1, 0.25]);
});

test('balance', async () => {
  assert.deepEqual(await client().getBalance(), { balance: 250, totalSpent: 1240.5 });
});

test('invalid key', async () => {
  await rejectsWith(client('WRONG').getBalance(), 'invalid_api_key');
  await rejectsWith(client('WRONG').listOrders(), 'invalid_api_key');
  await rejectsWith(client(null).getBalance(), 'invalid_api_key');
});

test('restricted', async () => {
  const err = await rejectsWith(client('RESTRICTED').getBalance(), 'account_restricted');
  assert.equal(err.httpStatus, 403);
});

test('html response', async () => {
  const err = await rejectsWith(client('HTMLKEY', { maxRetries: 0 }).getBalance(), 'invalid_response');
  assert.equal(err.httpStatus, 503);
  assert.match(err.message, /firewall/);
});

test('busy answer', async () => {
  const before = (await lastRequest()).count;
  const err = await rejectsWith(client('BUSYKEY', { maxRetries: 1 }).getBalance(), 'temporarily_unavailable');
  assert.equal(err.httpStatus, 503);
  assert.equal((await lastRequest()).count - before, 2);
  await rejectsWith(client('BUSYKEY', { maxRetries: 2 }).buyNumber(1146), 'temporarily_unavailable');
  assert.equal((await lastRequest()).count - before, 3);
});

test('price changed', async () => {
  const err = await rejectsWith(client().buyNumber(1146, { maxPrice: 10 }), 'price_changed');
  assert.equal(err.newPrice, 27.26);
});

test('buy errors', async () => {
  await rejectsWith(client().buyNumber(7001), 'no_numbers');
  const err = await rejectsWith(client().buyNumber(9000), 'insufficient_balance');
  assert.deepEqual([err.price, err.balance], [300, 250]);
  await rejectsWith(client().buyNumber(1146, { tier: 0.3 }), 'tier_unavailable');
  await assert.rejects(client().buyNumber(1146, { maxPrice: 0 }), RangeError);
});

test('buy and wait', async () => {
  const c = client();
  const order = await c.buyNumber(1146, { maxPrice: 40 });
  assert.ok(order.orderId > 0);
  assert.deepEqual([order.phoneNumber, order.price, order.expiresAt], ['6281234567890', 27.26, 1796413472]);
  assert.equal((await lastRequest()).query.max_price, '40');
  const s = await c.waitForSms(order.orderId, { timeout: 10000, interval: 50 });
  assert.equal(s.status, 'received');
  assert.deepEqual([s.code, s.messages.length, s.canRequestAnother], ['482913', 1, true]);
  await c.finishOrder(order.orderId);
});

test('tier buy', async () => {
  const order = await client().buyNumber(1146, { tier: 0.25 });
  assert.equal(order.price, 43.62);
  assert.equal((await lastRequest()).query.tier, '0.25');
});

test('cancel', async () => {
  const err = await rejectsWith(client().cancelOrder(601), 'cancel_too_early');
  assert.equal(err.retryAfter, 42);
  await rejectsWith(client().cancelOrder(603), 'already_completed');
  assert.equal(await client().cancelOrder(602), undefined);
});

test('cancelled and timeout', async () => {
  assert.equal((await client().getSms(777)).status, 'cancelled');
  await rejectsWith(client().waitForSms(777, { interval: 50 }), 'order_cancelled');
  await rejectsWith(client().waitForSms(888, { timeout: 300, interval: 50 }), 'timeout');
  await rejectsWith(client().getSms(404), 'order_not_found');
});

test('minimal sms', async () => {
  assert.deepEqual(await client().getSms(555),
    { orderId: 555, status: 'received', code: '1234', messages: [], canRequestAnother: false, expiresAt: null });
});

test('finish and repeat', async () => {
  await rejectsWith(client().finishOrder(605), 'finish_not_allowed');
  await rejectsWith(client().requestAnotherSms(606), 'repeat_not_available');
  assert.equal(await client().requestAnotherSms(607), undefined);
});

test('orders', async () => {
  const orders = await client().listOrders({ limit: 2 });
  assert.equal(orders.length, 2);
  assert.deepEqual([orders[1].orderId, orders[1].status, orders[1].code, orders[1].price], [123457, 'received', '482913', 27.26]);
  assert.deepEqual([orders[0].status, orders[0].code], ['waiting', null]);
  assert.deepEqual((await lastRequest()).query, { limit: '2', offset: '0', lang: 'en' });
  const rows = await client().listOrders();
  assert.deepEqual([rows[2].status, rows[2].price, rows[2].expiresAt], ['cancelled', null, null]);
});

test('user agent and lang', async () => {
  await client('TESTKEY', { userAgent: 'my-app/2.0', lang: 'tr' }).getBalance();
  const req = await lastRequest();
  assert.equal(req.user_agent, 'my-app/2.0 smsvar-node/' + VERSION);
  assert.equal(req.query.lang, 'tr');
  assert.throws(() => new Smsvar('x', { lang: 'de' }), TypeError);
});

test('network error', async () => {
  await rejectsWith(new Smsvar('TESTKEY', { baseUrl: 'http://127.0.0.1:9/api/', maxRetries: 0, timeout: 2000 }).getBalance(), 'network_error');
});

test('esm entry', async () => {
  const esm = await import('../index.mjs');
  assert.equal(esm.Smsvar, Smsvar);
  assert.equal(esm.default, Smsvar);
});
