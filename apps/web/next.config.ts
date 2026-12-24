import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";

const apiOrigin = process.env.API_ORIGIN ?? "http://localhost:4000";

/** Only our own pages may ask for the microphone, for spoken answers. Nothing uses the camera. */
const FEATURES = { microphone: "(self)", camera: "()" };

/** On every response. The proxy adds the Content Security Policy to pages. */
export const SECURITY_HEADERS = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // For responses the proxy skips, which carry no frame-ancestors rule
  { key: "X-Frame-Options", value: "DENY" },
  // Two years. Browsers ignore it over plain http, so local dev is unaffected.
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains",
  },
  {
    key: "Permissions-Policy",
    value: Object.entries(FEATURES)
      .map(([feature, allowed]) => `${feature}=${allowed}`)
      .join(", "),
  },
];

const config: NextConfig = {
  agentRules: false,
  poweredByHeader: false,
  // The image runs .next/standalone, which holds only the files the server needs
  output: "standalone",
  // Traced from the repo root, so workspace packages and the shared store are included
  outputFileTracingRoot: fileURLToPath(new URL("../..", import.meta.url)),
  async headers() {
    return [
      { source: "/:path*", headers: SECURITY_HEADERS },
      // A token is in these pages' URLs. The later rules win.
      {
        source: "/reset-password",
        headers: [{ key: "Referrer-Policy", value: "no-referrer" }],
      },
      {
        source: "/approve-email-change",
        headers: [{ key: "Referrer-Policy", value: "no-referrer" }],
      },
      {
        source: "/confirm-email",
        headers: [{ key: "Referrer-Policy", value: "no-referrer" }],
      },
    ];
  },
  // Workspace packages ship TypeScript source
  transpilePackages: [
    "@meritory/content",
    "@meritory/contracts",
    "@meritory/design-tokens",
    "@meritory/password",
    "@meritory/recall-client",
  ],
  // Locally, stand in for the edge gateway: the browser calls /api/v1 on the
  // same origin and it reaches Fastify. In AWS the edge does this routing.
  async rewrites() {
    return [
      { source: "/api/v1/:path*", destination: `${apiOrigin}/v1/:path*` },
    ];
  },
};

export default config;
