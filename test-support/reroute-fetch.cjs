/**
 * Sends every external fetch to the stub services at STUB_URL, so tests never touch real DNS,
 * Discord or IP mirrors. Loaded with `node --require` for the app, or required by Vitest.
 */
const realFetch = globalThis.fetch;
const dns = require('node:dns/promises');
const realLookup = dns.lookup;

// The app resolves the name of an IP mirror before it is fetched
dns.lookup = (host, options) =>
  process.env.STUB_URL && options?.all && /\./.test(host) ? Promise.resolve([{ address: '192.0.2.1', family: 4 }]) : realLookup(host, options);

globalThis.fetch = function reroutedFetch(input, init) {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
  if (!process.env.STUB_URL || ['localhost', '127.0.0.1'].includes(url.hostname)) {
    return realFetch(input, init);
  }
  const headers = new Headers(init?.headers);
  headers.set('x-original-host', url.hostname);
  return realFetch(`${process.env.STUB_URL}${url.pathname}${url.search}`, { ...init, headers });
};
