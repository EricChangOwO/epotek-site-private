import { GET, POST } from "../app/api/contact/route";
import { GET as health } from "../app/api/health/route";

export default {
  async fetch(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url);
    const contact = pathname === "/api/contact";
    if (!contact && pathname !== "/api/health") {
      return Response.json({ ok: false }, { status: 404 });
    }

    if (request.method === "GET" || request.method === "HEAD") {
      const response = contact ? await GET() : health();
      response.headers.set("X-Epotek-API", "worker");
      response.headers.set("Cache-Control", "no-store");
      return request.method === "HEAD" ? new Response(null, response) : response;
    }

    if (contact && request.method === "POST") {
      // Only trust the address supplied by Cloudflare on the Worker endpoint.
      const headers = new Headers(request.headers);
      headers.delete("x-forwarded-for");
      headers.set("x-vercel-forwarded-for", headers.get("cf-connecting-ip") || "unknown");
      return POST(new Request(request, { headers }));
    }

    return new Response(null, {
      status: 405,
      headers: { Allow: contact ? "GET, HEAD, POST" : "GET, HEAD" }
    });
  }
};
