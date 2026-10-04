import type { NextConfig } from "next";

const baseHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), interest-cohort=()" },
  { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
];

const pageCsp = [
  {
    key: "Content-Security-Policy",
    value: [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' blob: data:",
      "media-src 'self' blob:",
      "connect-src 'self'",
      "font-src 'self'",
      "object-src 'none'",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join("; "),
  },
];

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  reactStrictMode: true,
  // Loaded from node_modules at runtime (file-type imports strtok3 dynamically – must be traced).
  serverExternalPackages: ["sharp", "pg", "file-type", "yauzl", "yazl"],
  // The tracer misses conditional ("node") exports of file-type's dependency tree; include it whole.
  outputFileTracingIncludes: {
    "/api/**/*": [
      "./node_modules/{file-type,strtok3,token-types,uint8array-extras,ieee754,debug,ms,yauzl,pend,yazl,buffer-crc32}/**/*",
      "./node_modules/@tokenizer/**/*",
      "./node_modules/@borewit/**/*",
    ],
  },
  async headers() {
    return [
      { source: "/:path*", headers: baseHeaders },
      // API responses set their own (stricter) CSP, e.g. sandboxed downloads.
      { source: "/:path((?!api/).*)", headers: pageCsp },
    ];
  },
};

export default nextConfig;
