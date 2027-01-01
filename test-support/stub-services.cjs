/**
 * HTTP stand-in for the external services PulseDNS talks to: the Cloudflare API, Discord webhooks
 * and the public IP mirrors. Used in-process by Vitest and as a standalone process by Playwright.
 * Requests reach it through reroute-fetch.cjs, so the application code runs unmodified.
 */
const http = require('node:http');
const { randomUUID } = require('node:crypto');

const ZONE = { id: 'zone-1', name: 'example.com', status: 'active', paused: false };

function createStubServices() {
  const state = {};
  const reset = () =>
    Object.assign(state, {
      ipv4: '192.0.2.10', // null makes the mirrors fail
      ipv6: '2001:db8::10',
      zones: [ZONE],
      records: {},
      cloudflare: null, // null = normal, 'hang' = never answer, or { status, code, message }
      failOnly: null, // restrict the Cloudflare failure to one HTTP method
      failId: null, // or to one record
      failZone: null, // or to one zone
      failPage: null, // answer 500 for this page of any list
      delayMs: 0, // answer Cloudflare requests this much later
      discord: null, // null = 204, or { status, headers, body }
      requests: [],
    });
  reset();

  const send = (res, status, body, headers = {}) => {
    res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
    res.end(body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body));
  };
  const ok = (res, result, extra) => send(res, 200, { success: true, errors: [], messages: [], result, ...extra });
  const cfError = (res, status, code, message) =>
    send(res, status, { success: false, errors: [{ code, message }], messages: [], result: null });

  // Same limits as Cloudflare: 20 zones or 100 records a page unless asked, never more than 50 zones
  function list(res, query, all, defaultSize, maxSize) {
    const page = Number(query.get('page') || 1);
    const per_page = Math.min(Number(query.get('per_page') || defaultSize), maxSize);
    if (page === state.failPage) return cfError(res, 500, 1000, 'page failed');
    const result = all.slice((page - 1) * per_page, page * per_page);
    const total_pages = Math.ceil(all.length / per_page);
    return ok(res, result, { result_info: { page, per_page, count: result.length, total_count: all.length, total_pages } });
  }

  function cloudflare(req, res, path, body) {
    const query = new URL(req.url, 'http://stub').searchParams;
    if (state.cloudflare && (!state.failOnly || state.failOnly === req.method) && (!state.failId || path.endsWith(`/${state.failId}`)) && (!state.failZone || path.includes(`/${state.failZone}/`))) {
      if (state.cloudflare === 'hang') return;
      const { status, code, message } = state.cloudflare;
      return cfError(res, status, code, message);
    }
    if (!/^Bearer cf-test-token/.test(req.headers.authorization || '')) {
      return cfError(res, 400, 6003, 'Invalid request headers');
    }
    if (path === '/user/tokens/verify') return ok(res, { id: 'token-1', status: 'active' });
    if (path === '/zones') return list(res, query, state.zones, 20, 50);

    const match = path.match(/^\/zones\/([^/]+)\/dns_records(?:\/([^/]+))?$/);
    if (!match || !state.zones.some((z) => z.id === match[1])) return cfError(res, 404, 7003, 'Could not route to zone');
    const id = match[2];
    if (!id && req.method === 'POST') {
      const created = { id: `cf-${randomUUID()}`, zone_id: match[1], ...body };
      state.records[created.id] = created;
      return ok(res, created);
    }
    if (!id) return list(res, query, Object.values(state.records).filter((r) => (r.zone_id ?? ZONE.id) === match[1]), 100, 5000);
    const record = state.records[id];
    if (!record) return cfError(res, 404, 81044, 'Record does not exist.');
    if (req.method === 'DELETE') {
      delete state.records[id];
      return ok(res, { id });
    }
    if (req.method === 'PATCH') Object.assign(record, body);
    return ok(res, record);
  }

  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const host = req.headers['x-original-host'];
      const path = req.url.split('?')[0];
      const text = Buffer.concat(chunks).toString();
      const body = text ? JSON.parse(text) : undefined;

      if (path === '/__health') return send(res, 200, 'ok');
      if (path === '/__state') {
        if (req.method === 'POST') Object.assign(state, body);
        return send(res, 200, state);
      }

      if (host === 'api.cloudflare.com') {
        const apiPath = path.replace('/client/v4', '');
        state.requests.push({ service: 'cloudflare', method: req.method, path: apiPath, body });
        return void setTimeout(() => cloudflare(req, res, apiPath, body), state.delayMs);
      }
      if (/discord(app)?\.com$/.test(host || '')) {
        state.requests.push({ service: 'discord', method: req.method, path, body });
        const { status = 204, headers, body: reply } = state.discord || {};
        return send(res, status, reply, headers);
      }
      state.requests.push({ service: 'ip-mirror', method: req.method, path: host });
      const ip = /^(api6|ipv6)\./.test(host || '') ? state.ipv6 : state.ipv4;
      return ip ? send(res, 200, ip) : send(res, 503, 'unavailable');
    });
  });

  // Node closes idle connections after 5 s, which a busy test run can exceed between two requests
  server.keepAliveTimeout = 60_000;

  return {
    state,
    reset,
    listen: (port = 0) =>
      new Promise((resolve) =>
        server.listen(port, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`))
      ),
    close: () => {
      server.closeAllConnections();
      return new Promise((resolve) => server.close(resolve));
    },
  };
}

module.exports = { createStubServices, ZONE };

if (require.main === module) {
  createStubServices()
    .listen(Number(process.env.STUB_PORT || 4010))
    .then((url) => console.log(`Stub services listening on ${url}`));
}
