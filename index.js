'use strict';

const VERSION = '1.0.0';
const DEFAULT_BASE_URL = 'https://smsvar.com/api/';
const SANDBOX_KEY = 'sandbox';
const LANGUAGES = ['tr', 'en', 'zh', 'pt', 'es'];

class SmsvarError extends Error {
  constructor(code, message, httpStatus = null, response = null) {
    super(message);
    this.name = 'SmsvarError';
    this.code = code;
    this.httpStatus = httpStatus;
    this.response = response || {};
  }

  number(...keys) {
    for (const key of keys) {
      const value = this.response[key];
      if (value !== undefined && value !== null && value !== '' && !Number.isNaN(Number(value))) return Number(value);
    }
    return null;
  }

  get newPrice() { return this.number('new_price', 'yeni_fiyat'); }
  get retryAfter() { return this.number('retry_after'); }
  get price() { return this.number('price'); }
  get balance() { return this.number('balance'); }
}

const toInt = (v, d = null) => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? d : Math.trunc(Number(v)));
const toFloat = (v, d = null) => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? d : Number(v));
const toStr = (v) => (v === null || v === undefined || v === '' ? null : String(v));
const toStatus = (v) => {
  const n = toInt(v, 0);
  return n === 1 ? 'received' : n === -1 ? 'cancelled' : 'waiting';
};
const decimal = (v) => Number(v).toFixed(4).replace(/\.?0+$/, '');
const sleep = (ms, signal) => new Promise((resolve, reject) => {
  if (signal && signal.aborted) return reject(signal.reason || new Error('Aborted'));
  const t = setTimeout(resolve, ms);
  if (signal) signal.addEventListener('abort', () => { clearTimeout(t); reject(signal.reason || new Error('Aborted')); }, { once: true });
});

function sms(raw, orderId) {
  return {
    orderId: toInt(raw.id, orderId),
    status: toStatus(raw.status),
    code: toStr(raw.code),
    messages: (Array.isArray(raw.messages) ? raw.messages : []).filter((m) => m && typeof m === 'object')
      .map((m) => ({ code: toStr(m.code), text: toStr(m.text), date: toStr(m.date) })),
    canRequestAnother: toInt(raw.can_repeat, 0) === 1,
    expiresAt: toInt(raw.expires_at),
  };
}

class Smsvar {
  /**
   * @param {string|null} apiKey API key from the Profile page of the panel, or "sandbox" for test mode.
   * @param {object} [options]
   */
  constructor(apiKey = null, options = {}) {
    const { baseUrl = DEFAULT_BASE_URL, lang = 'en', timeout = 30000, userAgent = null, maxRetries = 2 } = options;
    if (!LANGUAGES.includes(lang)) throw new TypeError('lang must be one of: ' + LANGUAGES.join(', '));
    this.apiKey = apiKey;
    this.baseUrl = baseUrl.endsWith('/') ? baseUrl : baseUrl + '/';
    this.lang = lang;
    this.timeout = timeout;
    this.maxRetries = Math.max(0, maxRetries | 0);
    this.userAgent = (userAgent ? String(userAgent).trim() + ' ' : '') + 'smsvar-node/' + VERSION;
  }

  static sandbox(options = {}) {
    return new Smsvar(SANDBOX_KEY, options);
  }

  async listPlatforms() {
    const rows = await this.request('getCategories');
    return (Array.isArray(rows) ? rows : []).map((r) => ({ id: toInt(r.id, 0), name: String(r.name || '') }));
  }

  async listCountries(platformId) {
    const rows = await this.request('getServicesLive/' + int(platformId));
    return (Array.isArray(rows) ? rows : []).map((r) => ({
      serviceId: toInt(r.id, 0),
      country: String(r.name || ''),
      price: toFloat(r.price, 0),
      stock: toInt(r.stock, 0),
      recommended: toInt(r.recommended),
      iso2: toStr(r.iso2),
    }));
  }

  async getPrice(serviceId) {
    const r = await this.request('getServiceDetails/' + int(serviceId));
    return { serviceId: toInt(r.id, int(serviceId)), price: toFloat(r.price, 0), stock: toInt(r.stock, 0) };
  }

  async getBalance() {
    const r = await this.request(this.keyPath('getBalance'));
    return { balance: toFloat(r.balance, 0), totalSpent: toFloat(r.total_spent, 0) };
  }

  async getPriceOptions(serviceId) {
    const r = await this.request(this.keyPath('getServiceOffers/' + int(serviceId)));
    return {
      autoPrice: toFloat(r.auto_price),
      tiers: (Array.isArray(r.tiers) ? r.tiers : []).map((t) => ({ tier: toFloat(t.tier_key, 0), price: toFloat(t.price, 0), stock: toInt(t.stock, 0) })),
    };
  }

  /**
   * Buys a number; the price is taken from the balance. Never retried automatically.
   * @param {number} serviceId
   * @param {{maxPrice?: number, tier?: number, scenario?: string}} [options]
   */
  async buyNumber(serviceId, options = {}) {
    const query = {};
    if (options.maxPrice !== undefined && options.maxPrice !== null) {
      if (!(Number(options.maxPrice) > 0)) throw new RangeError('maxPrice must be greater than 0');
      query.max_price = decimal(options.maxPrice);
    }
    if (options.tier !== undefined && options.tier !== null) query.tier = String(Number(options.tier));
    if (options.scenario) query.scenario = String(options.scenario);
    const r = await this.request(this.keyPath('getNumber/' + int(serviceId)), query, false);
    return { orderId: toInt(r.number_id, 0), phoneNumber: String(r.number || ''), price: toFloat(r.price), expiresAt: toInt(r.expires_at) };
  }

  async getSms(orderId) {
    return sms(await this.request(this.keyPath('getMessage/' + int(orderId))), int(orderId));
  }

  /**
   * Polls getSms until the code arrives. Rejects with code "order_cancelled" or "timeout".
   * @param {number} orderId
   * @param {{timeout?: number, interval?: number, signal?: AbortSignal}} [options] milliseconds
   */
  async waitForSms(orderId, options = {}) {
    const { timeout = 20 * 60 * 1000, interval = 5000, signal } = options;
    const deadline = Date.now() + timeout;
    for (;;) {
      const s = await this.getSms(orderId);
      if (s.status === 'received') return s;
      if (s.status === 'cancelled') throw new SmsvarError('order_cancelled', 'The order was cancelled or expired; its price was refunded to the balance.');
      const left = deadline - Date.now();
      if (left <= 0) throw new SmsvarError('timeout', 'No SMS arrived within ' + timeout / 1000 + ' seconds.');
      await sleep(Math.min(interval, left), signal);
    }
  }

  async requestAnotherSms(orderId) {
    await this.request(this.keyPath('requestAnotherSms/' + int(orderId)), {}, false);
  }

  async finishOrder(orderId) {
    await this.request(this.keyPath('finishActivation/' + int(orderId)), {}, false);
  }

  async cancelOrder(orderId) {
    await this.request(this.keyPath('cancelNumber/' + int(orderId)), {}, false);
  }

  async listOrders(options = {}) {
    const query = {};
    if (options.limit !== undefined && options.limit !== null) {
      query.limit = Math.max(1, Math.min(500, int(options.limit)));
      query.offset = Math.max(0, int(options.offset || 0));
    }
    const r = await this.request(this.keyPath('getActivations'), query);
    return (Array.isArray(r.data) ? r.data : []).map((x) => ({
      orderId: toInt(x.id, 0),
      phoneNumber: String(x.number || ''),
      serviceId: toInt(x.service_id, 0),
      platform: String(x.category_name || ''),
      country: String(x.service_name || ''),
      status: toStatus(x.status),
      code: toStr(x.message),
      price: toFloat(x.buy_price),
      createdAt: toInt(x.time),
      expiresAt: toInt(x.expires_at),
      canRequestAnother: toInt(x.can_repeat, 0) === 1,
    }));
  }

  keyPath(path) {
    if (!this.apiKey) throw new SmsvarError('invalid_api_key', 'This method needs an API key. Get it on the Profile page of the panel.');
    return encodeURIComponent(this.apiKey) + '/' + path;
  }

  async request(path, query = {}, retry = true) {
    const url = new URL(path, this.baseUrl);
    for (const [k, v] of Object.entries({ ...query, lang: this.lang })) url.searchParams.set(k, String(v));
    const attempts = 1 + (retry ? this.maxRetries : 0);
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.send(url);
      } catch (err) {
        const temporary = err instanceof SmsvarError && (err.code === 'network_error' || err.httpStatus === 429
          || err.httpStatus >= 500);
        if (!temporary || attempt >= attempts - 1) throw err;
        await sleep(500 * 2 ** attempt);
      }
    }
  }

  async send(url) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeout);
    let res;
    let text;
    try {
      res = await fetch(url, { headers: { 'User-Agent': this.userAgent, Accept: 'application/json' }, signal: controller.signal });
      text = await res.text();
    } catch (err) {
      throw new SmsvarError('network_error', 'Could not reach the SMSVAR API: ' + (err && err.name === 'AbortError' ? 'timed out' : (err && err.cause && err.cause.code) || (err && err.message)));
    } finally {
      clearTimeout(timer);
    }
    return decode(res.status, text);
  }
}

function int(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) throw new TypeError('Expected a number, got ' + v);
  return Math.trunc(n);
}

function decode(status, text) {
  let data;
  try {
    data = text.trim() ? JSON.parse(text) : undefined;
  } catch (e) {
    data = undefined;
  }
  if (data === undefined || data === null) {
    const snippet = text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160);
    const hint = text.includes('One moment') ? ' The request may have been blocked by a firewall; send a descriptive User-Agent.' : '';
    throw new SmsvarError('invalid_response', 'Unexpected response (HTTP ' + status + '): ' + (snippet || 'empty body') + hint, status);
  }
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    const failed = data.success === false || (typeof data.error === 'string' && data.error.trim() !== '');
    if (data.error_code || failed || status >= 400) {
      const message = ['message', 'error', 'title'].map((k) => data[k]).find((v) => typeof v === 'string' && v.trim()) || 'Request failed (HTTP ' + status + ').';
      throw new SmsvarError(String(data.error_code || (status >= 400 ? 'http_error' : 'request_failed')), message, status, data);
    }
  } else if (status >= 400) {
    throw new SmsvarError('http_error', 'Request failed (HTTP ' + status + ').', status);
  }
  return data;
}

module.exports = { Smsvar, SmsvarError, SANDBOX_KEY, DEFAULT_BASE_URL, LANGUAGES, VERSION };
module.exports.default = Smsvar;
