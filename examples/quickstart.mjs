// Buy a WhatsApp number, wait for the code and close the order.
//   SMSVAR_API_KEY=sandbox node examples/quickstart.mjs
// With the key "sandbox" nothing is charged: the number is fictional and a code arrives after about 15 seconds.
import { Smsvar, SmsvarError } from 'smsvar';

const client = new Smsvar(process.env.SMSVAR_API_KEY || 'sandbox', { userAgent: 'quickstart/1.0' });

const whatsapp = (await client.listPlatforms()).find((p) => p.name.toLowerCase() === 'whatsapp');
const offers = (await client.listCountries(whatsapp.id)).filter((o) => o.stock > 0);
offers.sort((a, b) => (a.recommended ?? 99) - (b.recommended ?? 99) || a.price - b.price);
const offer = offers[0];
console.log(`Buying ${offer.country} for at most ${offer.price.toFixed(2)} TRY`);

let order;
try {
  order = await client.buyNumber(offer.serviceId, { maxPrice: offer.price });
} catch (err) {
  if (err instanceof SmsvarError && err.code === 'price_changed') {
    console.log(`The price is now ${err.newPrice.toFixed(2)} TRY; run again to accept it.`);
    process.exit(1);
  }
  throw err;
}

console.log(`Number: +${order.phoneNumber} (order ${order.orderId})`);
try {
  const sms = await client.waitForSms(order.orderId, { timeout: 5 * 60 * 1000 });
  console.log('Code:', sms.code);
  await client.finishOrder(order.orderId);
} catch (err) {
  if (err instanceof SmsvarError && err.code === 'timeout') {
    await client.cancelOrder(order.orderId); // allowed 2-10 minutes after purchase; the price goes back to the balance
    console.log('No SMS in 5 minutes, the order was cancelled.');
  } else {
    throw err;
  }
}
