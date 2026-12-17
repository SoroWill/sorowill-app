import createNextIntlPlugin from 'next-intl/plugin';

const withNextIntl = createNextIntlPlugin();

/**
 * HTTP/2 Server Push (#948)
 *
 * Next.js does not expose a direct server-push API, so we emit HTTP/2
 * `Link` resource hints (`rel=preload`) for critical assets. Compliant
 * HTTP/2 servers/CDNs (e.g. nginx, Cloudflare, Vercel) translate these
 * into server push or early hints, letting the browser fetch critical
 * resources in parallel with the HTML document instead of waiting for
 * the parser to discover them. Expected gain: reduced time-to-first-byte
 * for critical assets and faster first contentful paint.
 */
const criticalResourceHints = [
  '</_next/static/css/app.css>; rel=preload; as=style',
  '</_next/static/chunks/main.js>; rel=preload; as=script',
  '</_next/static/chunks/webpack.js>; rel=preload; as=script',
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  async headers() {
    return [
      {
        // Encrypt in transit (#911): force HTTPS for a year, including
        // subdomains, and never downgrade to plaintext HTTP.
        source: '/:path*',
        headers: [
          {
            key: 'Strict-Transport-Security',
            value: 'max-age=31536000; includeSubDomains; preload',
          },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        ],
      },
      {
        // HTTP/2 Server Push resource hints (#948): preload critical assets
        // so the browser can fetch them in parallel with the document.
        source: '/:path*',
        headers: criticalResourceHints.map((value) => ({
          key: 'Link',
          value,
        })),
      },
    ];
  },
  images: {
    formats: ['image/avif', 'image/webp'],
    remotePatterns: [
      {
        protocol: 'https',
        hostname: '**',
      },
    ],
  },
};

export default withNextIntl(nextConfig);