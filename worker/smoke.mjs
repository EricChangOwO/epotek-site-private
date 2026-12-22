import assert from "node:assert/strict";
import test from "node:test";

const origin = process.argv.includes("--proxy") ? "http://127.0.0.1:3182" : "http://127.0.0.1:8787";
const contact = origin + "/api/contact";

test("Worker serves health and public settings", async () => {
  const health = await fetch(origin + "/api/health");
  assert.equal(health.headers.get("x-epotek-api"), "worker");
  assert.deepEqual(await health.json(), { ok: true, service: "epotek-site" });
  const settings = await fetch(contact);
  assert.equal(settings.headers.get("cache-control"), "no-store");
  assert.deepEqual(await settings.json(), { ok: true, siteKey: "test-key" });
  assert.equal((await fetch(contact, { method: "HEAD" })).status, 200);
  assert.equal((await fetch(contact, { method: "DELETE" })).status, 405);
  assert.equal((await fetch(origin + "/api/missing")).status, 404);
});

test("Reject malformed and oversized requests", async () => {
  for (const [body, status] of [["{", 400], ["{}", 400], ["x".repeat(20001), 413]]) {
    const response = await fetch(contact, { method: "POST", body });
    assert.equal(response.status, status);
    assert.equal((await response.json()).ok, false);
  }
});

test("Validate attachments and fail closed without verification credentials", async () => {
  const form = new FormData();
  form.set("name", "Local");
  form.set("message", "No email should be sent");
  form.set("email", "test@example.com");
  form.set("language", "en");
  form.set("turnstileToken", "dummy");
  form.set("attachments", new Blob(["test"]), "bad.exe");
  const rejected = await fetch(contact, { method: "POST", body: form });
  assert.equal(rejected.status, 400);
  assert.match((await rejected.json()).error, /Unsupported file/);
  form.set("attachments", new Blob(["test"]), "good.pdf");
  const unavailable = await fetch(contact, { method: "POST", body: form });
  assert.equal(unavailable.status, 503);
  assert.match((await unavailable.json()).error, /Verification service/);
});
