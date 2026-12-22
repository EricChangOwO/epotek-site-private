import { buildMessage, contactGet, contactPost, MAX_JSON_BYTES, MAX_MULTIPART_BYTES, type ContactEnvironment, type Inquiry } from "../lib/contact";

interface MailPayload {
  from: string | { email: string; name: string };
  to: string[];
  replyTo: string;
  subject: string;
  text: string;
  html: string;
  attachments: { filename: string; content: Uint8Array; type: string; disposition: "attachment" }[];
}

interface Env extends ContactEnvironment {
  EMAIL?: { send(message: MailPayload): Promise<{ messageId: string }> };
  MAIL_FROM?: string;
  MAIL_FROM_NAME?: string;
  CONTACT_TO?: string;
}

function error(status: number, message: string) {
  return Response.json({ ok: false, error: message }, { status, headers: { "Cache-Control": "no-store" } });
}

async function send(inquiry: Inquiry, env: Env) {
  const from = env.MAIL_FROM?.trim();
  const to = (env.CONTACT_TO || "").split(",").map((address) => address.trim()).filter(Boolean);
  if (!env.EMAIL || !from || !to.length) return false;
  await env.EMAIL.send({
    from: env.MAIL_FROM_NAME ? { email: from, name: env.MAIL_FROM_NAME } : from,
    to,
    replyTo: inquiry.email,
    ...buildMessage(inquiry),
    attachments: inquiry.attachments.map(({ filename, content }) => ({
      filename,
      content,
      type: filename.toLowerCase().endsWith(".pdf") ? "application/pdf" : "application/octet-stream",
      disposition: "attachment"
    }))
  });
  return true;
}

// Keep the existing limits even for requests that reach the Worker directly.
async function boundedRequest(request: Request): Promise<Request | Response> {
  const multipart = (request.headers.get("content-type") || "").includes("multipart/form-data");
  const limit = multipart ? MAX_MULTIPART_BYTES : MAX_JSON_BYTES;
  const tooLarge = () => error(413, "附件過大，請直接來信 sales@epotek.com.tw。 / Attachments are too large.");
  if (Number(request.headers.get("content-length") || 0) > limit) return tooLarge();
  if (!request.body) return request;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel().catch(() => {});
        return tooLarge();
      }
      chunks.push(value);
    }
  } catch {
    return error(400, "Invalid request body");
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let cursor = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, cursor);
    cursor += chunk.byteLength;
  }
  const headers = new Headers(request.headers);
  headers.set("content-length", String(size));
  return new Request(request.url, { method: request.method, headers, body: bytes });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (new URL(request.url).pathname !== "/api/contact") return error(404, "Not found");
    if (request.method !== "GET" && request.method !== "POST") {
      return Response.json({ ok: false, error: "Method not allowed" }, { status: 405, headers: { Allow: "GET, POST" } });
    }
    if (!env.TURNSTILE_SITE_KEY || !env.TURNSTILE_SECRET || !env.TURNSTILE_ALLOWED_HOSTNAMES?.trim()) {
      return error(503, "Verification service is not configured");
    }
    if (request.method === "GET") return contactGet(env);
    const bounded = await boundedRequest(request);
    if (bounded instanceof Response) return bounded;
    // The original client IP isn't necessarily available through a Vercel rewrite.
    // Turnstile remoteip is optional; do not trust arbitrary forwarded headers.
    return contactPost(bounded, { ...env, TURNSTILE_TESTING: undefined }, (inquiry) => send(inquiry, env), "unknown");
  }
};
