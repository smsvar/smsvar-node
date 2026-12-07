# SMSVAR Node.js SDK

Official Node.js client for the [SMSVAR](https://smsvar.com) SMS verification API. Buy a one-time virtual number for WhatsApp, Telegram, Google and many other apps, read the SMS code and cancel or close the order from your code.

- No dependencies, Node.js 18+ (built-in `fetch`), ESM and CommonJS
- TypeScript definitions included
- One error type with stable error codes
- Test mode: try every call for free with the key `sandbox`

## Install

```bash
npm install smsvar
```

## Quick start

```js
import { Smsvar, SmsvarError } from 'smsvar';   // or: const { Smsvar } = require('smsvar');

const client = new Smsvar(process.env.SMSVAR_API_KEY);   // Profile page of the panel

// 1. Find the platform and a country
const whatsapp = (await client.listPlatforms()).find((p) => p.name.toLowerCase() === 'whatsapp');
const offer = (await client.listCountries(whatsapp.id)).find((o) => o.recommended === 1);

// 2. Buy the number; nothing is charged if the live price is above maxPrice
const order = await client.buyNumber(offer.serviceId, { maxPrice: offer.price });
console.log('Number:', order.phoneNumber);

// 3. Wait for the code, then close the order
const sms = await client.waitForSms(order.orderId);
console.log('Code:', sms.code);
await client.finishOrder(order.orderId);
```

## Test mode

```js
const client = Smsvar.sandbox();                    // same as new Smsvar('sandbox')
const order = await client.buyNumber(1146);         // fictional number, no charge
const sms = await client.waitForSms(order.orderId); // code arrives after about 15 seconds
```

Test mode uses the real catalog and the same rules and response shapes as live orders, but no account, balance or real number. `listOrders` returns sample orders; orders bought in test mode are not listed. Pass `scenario` to `buyNumber` for the other outcomes:

| `scenario` | Result |
| --- | --- |
| `no_sms` | No code arrives; the order can be cancelled 2 to 10 minutes after purchase and expires at 20 minutes. |
| `no_numbers` | `no_numbers` error |
| `no_balance` | `insufficient_balance` error |
| `price_changed` | `price_changed` error with `newPrice` |

## Methods

All methods return promises.

| Method | API endpoint | Resolves to |
| --- | --- | --- |
| `listPlatforms()` | `getCategories` | `Platform[]` |
| `listCountries(platformId)` | `getServicesLive/{id}` | `CountryOffer[]` with live price and stock |
| `getPrice(serviceId)` | `getServiceDetails/{id}` | `Price` |
| `getPriceOptions(serviceId)` | `getServiceOffers/{id}` | `PriceOptions` |
| `getBalance()` | `getBalance` | `Balance` |
| `buyNumber(serviceId, { maxPrice, tier })` | `getNumber/{id}` | `Order` |
| `getSms(orderId)` | `getMessage/{id}` | `Sms` |
| `waitForSms(orderId, { timeout, interval, signal })` | polls `getMessage` | `Sms` |
| `requestAnotherSms(orderId)` | `requestAnotherSms/{id}` | `undefined` |
| `finishOrder(orderId)` | `finishActivation/{id}` | `undefined` |
| `cancelOrder(orderId)` | `cancelNumber/{id}` | `undefined` |
| `listOrders({ limit, offset })` | `getActivations` | `OrderInfo[]` |

Catalog methods work without an API key. Prices are in Turkish lira (TRY). Phone numbers include the country code without `+`. `waitForSms` takes milliseconds (default timeout 20 minutes, interval 5 seconds).

## Errors

Every failure rejects with `SmsvarError`. Branch on `code`; `message` is human-readable and follows `lang`.

```js
try {
  await client.buyNumber(1146, { maxPrice: 30 });
} catch (err) {
  if (!(err instanceof SmsvarError)) throw err;
  if (err.code === 'price_changed') console.log('New price:', err.newPrice);
  else if (err.code === 'insufficient_balance') console.log('Price', err.price, 'balance', err.balance);
  else console.log(err.code, err.message);
}
```

| Code | Meaning |
| --- | --- |
| `invalid_api_key` | Wrong or reset API key |
| `account_restricted` | The account is restricted (HTTP 403); contact support |
| `service_not_found` | Unknown `service_id` |
| `no_numbers` | No numbers in stock for this offer right now |
| `price_changed` | Live price is above `maxPrice`; nothing was charged (`newPrice`) |
| `tier_unavailable` | The price tier is no longer available |
| `insufficient_balance` | Balance is lower than the price (`price`, `balance`) |
| `order_not_found` | No such order in this account |
| `cancel_too_early` | Cancelling opens 2 minutes after purchase (`retryAfter` seconds) |
| `cancel_window_closed` | 10 minutes have passed; an order without a code is refunded when it expires |
| `already_completed` | The code has arrived; the order cannot be cancelled |
| `already_cancelled` | The order is already cancelled |
| `finish_not_allowed` | Only orders with a code can be finished |
| `repeat_not_available` | Another SMS cannot be requested for this order |
| `order_expired` | The order has expired |
| `temporarily_unavailable`, `internal_error` | Try again in a few minutes |
| `timeout`, `order_cancelled` | Thrown by `waitForSms` |
| `network_error`, `invalid_response` | The API could not be reached or did not answer with JSON |

## Order rules

- An order lasts 20 minutes. If no code arrives, it is cancelled automatically and the price is refunded to your SMSVAR balance.
- An order without a code can be cancelled from 2 to 10 minutes after purchase.
- An order that has received a code cannot be cancelled. While it is active you can request one more SMS for free.
- Refunds go to the SMSVAR balance only.
- `getSms` asks the provider at most every 5 seconds; poll every 5 to 10 seconds.
- `buyNumber`, `cancelOrder`, `finishOrder` and `requestAnotherSms` are never retried automatically. If `buyNumber` times out, check `listOrders()` before buying again.

## Options

```js
new Smsvar(apiKey, {
  lang: 'en',             // message language: tr, en, zh, pt, es
  timeout: 30000,         // milliseconds per request
  maxRetries: 2,          // for read-only calls on network errors, HTTP 429 and 5xx
  userAgent: 'my-app/1.0' // sent before smsvar-node/x.y.z
});
```

Keep the API key on the server. Do not use it in browser code: anyone who sees it can spend your balance.

## Development

```bash
npm test   # starts test/mock_server.py automatically (needs python3)
```

## Links

- API documentation: https://smsvar.com/en/sms-verification-api
- MCP server for AI assistants: https://smsvar.com/mcp
- OpenAPI: https://smsvar.com/openapi.json
- Support: https://smsvar.com/en/contact

## Türkçe

SMSVAR SMS onay API'sinin resmi Node.js kütüphanesi. Kurulum `npm install smsvar`, belge: https://smsvar.com/sms-onay-api. Ücretsiz denemek için anahtar yerine `sandbox` yazın.

## License

MIT © IRODEV LTD
