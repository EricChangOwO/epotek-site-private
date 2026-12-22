import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async rewrites() {
    const workerUrl = process.env.CONTACT_WORKER_URL;
    const contactRewrite = workerUrl
      ? [{ source: "/api/contact", destination: new URL("/api/contact", workerUrl).toString() }]
      : [];
    return {
      beforeFiles: contactRewrite,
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
