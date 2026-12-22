import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async rewrites() {
    const origin = process.env.EPOTEK_API_ORIGIN?.trim();
    const beforeFiles = [];
    if (origin) {
      const url = new URL(origin);
      if (
        (url.protocol !== "https:" && !(url.protocol === "http:" && url.hostname === "127.0.0.1")) ||
        url.username || url.password || url.pathname !== "/" || url.search || url.hash
      ) {
        throw new Error("EPOTEK_API_ORIGIN must be an HTTPS origin without a path");
      }
      for (const path of ["/api/contact", "/api/health"]) {
        beforeFiles.push({ source: path, destination: url.origin + path });
      }
    }
    return {
      beforeFiles,
      afterFiles: [{ source: "/", destination: "/index.html" }],
      fallback: []
    };
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" }
        ]
      }
    ];
  }
};

export default nextConfig;
