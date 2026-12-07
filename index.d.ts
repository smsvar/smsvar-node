export type Language = 'tr' | 'en' | 'zh' | 'pt' | 'es';
export type OrderStatus = 'waiting' | 'received' | 'cancelled';
export type TestScenario = 'success' | 'no_sms' | 'no_numbers' | 'no_balance' | 'price_changed';

export interface SmsvarOptions {
  /** Default https://smsvar.com/api/ */
  baseUrl?: string;
  /** Language of error messages. Default "en". */
  lang?: Language;
  /** Milliseconds per request. Default 30000. */
  timeout?: number;
  /** Your app name, sent before smsvar-node/x.y.z. */
  userAgent?: string | null;
  /** Retries of read-only calls on network errors and HTTP 5xx. Default 2. */
  maxRetries?: number;
}

export interface Platform { id: number; name: string; }
export interface CountryOffer { serviceId: number; country: string; price: number; stock: number; recommended: number | null; iso2: string | null; }
export interface Price { serviceId: number; price: number; stock: number; }
export interface PriceTier { tier: number; price: number; stock: number; }
export interface PriceOptions { autoPrice: number | null; tiers: PriceTier[]; }
export interface Balance { balance: number; totalSpent: number; }
export interface Order { orderId: number; phoneNumber: string; price: number | null; expiresAt: number | null; }
export interface SmsMessage { code: string | null; text: string | null; date: string | null; }
export interface Sms {
  orderId: number;
  status: OrderStatus;
  code: string | null;
  messages: SmsMessage[];
  canRequestAnother: boolean;
  expiresAt: number | null;
}
export interface OrderInfo {
  orderId: number;
  phoneNumber: string;
  serviceId: number;
  platform: string;
  country: string;
  status: OrderStatus;
  code: string | null;
  price: number | null;
  createdAt: number | null;
  expiresAt: number | null;
  canRequestAnother: boolean;
}

export type ErrorCode =
  | 'invalid_api_key' | 'account_restricted' | 'service_not_found' | 'service_unavailable' | 'no_numbers'
  | 'tier_unavailable' | 'price_changed' | 'insufficient_balance' | 'temporarily_unavailable' | 'internal_error'
  | 'order_not_found' | 'order_expired' | 'already_completed' | 'already_cancelled' | 'cancel_too_early'
  | 'cancel_window_closed' | 'cancel_not_allowed' | 'cancel_failed' | 'repeat_not_available' | 'repeat_failed'
  | 'finish_not_allowed' | 'not_supported' | 'invalid_parameter'
  | 'timeout' | 'order_cancelled' | 'network_error' | 'invalid_response' | 'http_error' | 'request_failed'
  | (string & {});

export class SmsvarError extends Error {
  readonly code: ErrorCode;
  readonly httpStatus: number | null;
  readonly response: Record<string, unknown>;
  /** Current price for "price_changed". */
  readonly newPrice: number | null;
  /** Seconds until cancelling opens, for "cancel_too_early". */
  readonly retryAfter: number | null;
  /** Price and balance for "insufficient_balance". */
  readonly price: number | null;
  readonly balance: number | null;
}

export class Smsvar {
  constructor(apiKey?: string | null, options?: SmsvarOptions);
  /** Test mode (API key "sandbox"): fictional numbers, a code after about 15 seconds, no charges. */
  static sandbox(options?: SmsvarOptions): Smsvar;
  listPlatforms(): Promise<Platform[]>;
  listCountries(platformId: number): Promise<CountryOffer[]>;
  getPrice(serviceId: number): Promise<Price>;
  getBalance(): Promise<Balance>;
  getPriceOptions(serviceId: number): Promise<PriceOptions>;
  buyNumber(serviceId: number, options?: { maxPrice?: number; tier?: number; scenario?: TestScenario }): Promise<Order>;
  getSms(orderId: number): Promise<Sms>;
  waitForSms(orderId: number, options?: { timeout?: number; interval?: number; signal?: AbortSignal }): Promise<Sms>;
  requestAnotherSms(orderId: number): Promise<void>;
  finishOrder(orderId: number): Promise<void>;
  cancelOrder(orderId: number): Promise<void>;
  listOrders(options?: { limit?: number; offset?: number }): Promise<OrderInfo[]>;
}

export const SANDBOX_KEY: 'sandbox';
export const DEFAULT_BASE_URL: string;
export const LANGUAGES: Language[];
export const VERSION: string;
export default Smsvar;
