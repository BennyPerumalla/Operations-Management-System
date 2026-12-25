// In-memory stand-in for the Dellivery TMS, with switchable faults.
// Used by console.test.mjs, or run it by hand and point TMS_BASE_URL at it:
//   node tests/mock-tms.mjs 3201
//   curl -X POST localhost:3201/__fault -d '{"mode":"500","count":5,"match":"/reattempt"}'
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';

const people = [
  ['Aarav Mehta', 'en', 'CUSTOMER_NOT_REACHABLE', 'Mumbai', '400050'],
  ['Priya Sharma', 'hinglish', 'ADDRESS_ISSUE', 'Delhi', '110092'],
  ['कविता शर्मा', 'hi', 'CUSTOMER_NOT_REACHABLE', 'Delhi', '110017'],
  ['கவின் குமார்', 'ta', 'ADDRESS_ISSUE', 'Chennai', '600020'],
  ['Neha Rao', 'en', 'COD_NOT_READY', 'Bengaluru', '560066'],
];

export function mockTms() {
  const shipments = new Map();
  const seen = new Map();
  const calls = [];
  let fault = null;
  let serial = 0;

  function add([name, lang, reason, city, pincode], extra = {}) {
    const n = ++serial;
    const s = {
      awb: 'DLVMOCK' + String(100000 + n),
      ndr_id: 'NDR' + n,
      brand: ['Wakefit', 'Plum', 'boAt'][n % 3],
      reason_code: reason,
      attempt_no: (n % 2) + 1,
      cod_amount: 499 + n * 250,
      payment_mode: 'COD',
      status: 'NDR',
      customer: { name, phone: '90000' + String(10000 + n), preferred_language: lang },
      address: { line1: `${n} Old Mill Road`, landmark: '', city, pincode },
      next_attempt: null,
      payment_link: null,
      opted_out: false,
      ...extra,
    };
    shipments.set(s.awb, s);
    return s;
  }
  people.forEach((p) => add(p));

  function write(s, action, body) {
    if (action === 'reattempt') {
      s.status = 'REATTEMPT_SCHEDULED';
      s.next_attempt = { date: body.date, slot: body.slot };
    } else if (action === 'address') {
      s.status = 'ADDRESS_UPDATED';
      s.address = body;
    } else if (action === 'payment-mode') {
      s.payment_mode = 'PREPAID_PENDING';
      s.payment_link = 'https://pay.example.test/l/' + s.awb.toLowerCase();
    } else if (action === 'rto') s.status = 'RTO_CONFIRMED';
    else if (action === 'opt-out') s.opted_out = true;
  }

  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {};
    const url = new URL(req.url, 'http://mock.invalid');
    const send = (status, data, headers = {}) => {
      res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
      res.end(JSON.stringify(data));
    };
    if (url.pathname === '/__fault') {
      fault = body.mode ? { count: 1, match: '', ...body } : null;
      return send(200, { fault });
    }
    const key = req.headers.authorization?.replace('Bearer ', '') || '';
    calls.push({ method: req.method, path: url.pathname, idem: req.headers['idempotency-key'] });

    let drop = false;
    let ignore = false; // answer 200 but save nothing
    if (fault && fault.count > 0 && url.pathname.includes(fault.match)) {
      fault.count--;
      if (fault.mode === '429') return send(429, { error: 'Too many requests' }, { 'Retry-After': '1' });
      if (fault.mode === 'drop') drop = true;
      else if (fault.mode === 'ignore') ignore = true;
      else return send(Number(fault.mode), { error: `Injected HTTP ${fault.mode}` });
    }
    if (url.pathname === '/v1/sandbox/tenants')
      return send(200, { tenant_id: 'mock', api_key: 'tms_mock_' + 'k'.repeat(12) + serial, ndr_events: shipments.size });
    if (!key.startsWith('tms_') || key.includes('bad')) return send(401, { error: 'Invalid API key' });

    const pin = url.pathname.match(/^\/v1\/pincodes\/(\d+)$/)?.[1];
    if (pin) {
      const valid = /^[1-9]\d{5}$/.test(pin);
      return send(200, { pincode: pin, valid, serviceable: valid && !pin.endsWith('999') });
    }
    if (url.pathname === '/v1/ndr') {
      const awb = url.searchParams.get('awb');
      const all = [...shipments.values()].filter((s) => (awb ? s.awb === awb : s.status === 'NDR'));
      const page = Number(url.searchParams.get('page') || 1);
      const per = Number(url.searchParams.get('per_page') || 50);
      const next = page * per < all.length ? page + 1 : null;
      return send(200, { data: all.slice((page - 1) * per, page * per), page, per_page: per, total: all.length, next_page: next });
    }
    if (url.pathname === '/v1/sandbox/ndr') {
      const made = add([body.customer_name || 'Customer', body.language, body.reason_code, 'Pune', '411001']);
      return send(200, made);
    }
    const [, awb, action] = url.pathname.match(/^\/v1\/shipments\/([^/]+)(?:\/(.+))?$/) || [];
    const s = shipments.get(awb);
    if (!s) return send(404, { error: 'Unknown shipment' });
    if (action && req.method === 'POST') {
      const idem = req.headers['idempotency-key'];
      if (!ignore && !seen.has(idem)) {
        write(s, action, body);
        seen.set(idem, action);
      }
      if (drop) return res.destroy();
    }
    send(200, s);
  });

  return {
    shipments,
    calls,
    writes: () => [...seen.keys()],
    setFault: (f) => (fault = f && { count: 1, match: '', ...f }),
    listen: (port = 0) =>
      new Promise((done) =>
        server.listen(port, '127.0.0.1', () => done(`http://127.0.0.1:${server.address().port}`)),
      ),
    close: () => {
      server.closeAllConnections();
      return new Promise((done) => server.close(done));
    },
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href)
  console.log('Mock TMS at', await mockTms().listen(Number(process.argv[2] || 3201)));
