const test = require('node:test');
const assert = require('node:assert/strict');
const worker = require('../.worker-test/workers/contact.js').default;

const deliveries = [];
const env = {
  TURNSTILE_SITE_KEY: 'public-test-key',
  TURNSTILE_SECRET: 'fake-secret',
  TURNSTILE_ALLOWED_HOSTNAMES: 'epotek-site-private.vercel.app',
  MAIL_FROM: 'website@example.test',
  CONTACT_TO: 'one@example.test,two@example.test',
  EMAIL: { send: async (message) => { deliveries.push(message); return { messageId: 'mock-id' }; } }
};

const request = (method, body) => new Request('https://epotek-contact.example.test/api/contact', { method, body });

test('GET exposes only site key; unrelated paths rejected', async () => {
  assert.deepEqual(await (await worker.fetch(request('GET'), env)).json(), { ok: true, siteKey: 'public-test-key' });
  assert.equal((await worker.fetch(new Request('https://epotek-contact.example.test/other'), env)).status, 404);
  assert.equal((await worker.fetch(request('GET'), { ...env, TURNSTILE_SECRET: undefined })).status, 503);
});

test('POST sends valid attachments to both configured recipients and rejects bad verification', async (t) => {
  const mock = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ success: true, hostname: 'epotek-site-private.vercel.app', action: 'turnstile-spin-v2' }));
  function form(filename = 'pcb.pdf') {
    const f = new FormData();
    for (const [key, value] of Object.entries({
      name: 'Test User', email: 'reply@example.test', language: 'en',
      message: 'Mock test only; no email sent', turnstileToken: 'mock-token'
    })) f.set(key, value);
    f.append('attachments', new File([new Uint8Array([37, 80, 68, 70])], filename, { type: 'application/pdf' }));
    return f;
  }
  const res = await worker.fetch(request('POST', form()), env);
  assert.equal(res.status, 200);
  assert.deepEqual(deliveries[0].to, ['one@example.test', 'two@example.test']);
  assert.equal(deliveries[0].replyTo, 'reply@example.test');
  assert.equal(deliveries[0].attachments[0].filename, 'pcb.pdf');
  assert.deepEqual([...deliveries[0].attachments[0].content], [37, 80, 68, 70]);
  assert.equal(deliveries[0].attachments[0].disposition, 'attachment');
  assert.equal((await worker.fetch(request('POST', form('bad.exe')), env)).status, 400);
  mock.mock.mockImplementation(async () => Response.json({ success: true, hostname: 'wrong.example.test', action: 'turnstile-spin-v2' }));
  assert.equal((await worker.fetch(request('POST', form()), env)).status, 403);
  assert.equal(deliveries.length, 1);
});

test('body limit also applies without Content-Length', async () => {
  const oversized = request('POST', 'x'.repeat(20001));
  assert.equal((await worker.fetch(oversized, env)).status, 413);
});
