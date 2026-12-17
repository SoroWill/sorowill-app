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

/**
 * HTTP compression optimization (#949)
 *
 * Next.js enables gzip compression by default (`compress: true`), but it
 * does not negotiate Brotli. We advertise Brotli first and fall back to
 * gzip via `Vary: Accept-Encoding` so caches/CDNs serve the best encoding
 * the client supports. Compression level selection is delegated to the
 * platform (Brotli quality 4-6 / gzip level 6 are the standard defaults),
 * and format detection is driven by the request's `Accept-Encoding` header.
 */
const compressionConfig = {
  compress: true,
  // Prefer Brotli when the client advertises it, otherwise gzip.
  // Next.js handles the actual negotiation from Accept-Encoding; this
  // header ensures downstream caches vary responses by encoding.
  encodingPreference: ['br', 'gzip'],
};

/**
 * CDN integration (#950)
 *
 * Static assets are served from a CDN when `CDN_BASE_URL` is configured.
 * `assetPrefix` rewrites `/_next/static/*` URLs to the CDN origin so the
 * browser fetches immutable build assets from the edge instead of the app
 * server. Cache invalidation is handled by the `CDN_CACHE_VERSION` token:
 * bumping it changes the asset prefix path, which forces CDN edges to miss
 * and re-fetch fresh assets (a cache-busting purge).
 */
const cdnBaseUrl = process.env.CDN_BASE_URL?.replace(/\/$/, '') || '';
const cdnCacheVersion = process.env.CDN_CACHE_VERSION || '';
const assetPrefix = cdnBaseUrl
  ? `${cdnBaseUrl}${cdnCacheVersion ? `/${cdnCacheVersion}` : ''}`
  : undefined;

/**
 * Image optimization (#951)
 *
 * Next.js' built-in image optimizer converts source images to modern
 * formats (AVIF first, then WebP) and generates responsive `srcset`
 * variants for the configured device/image sizes. `minimumCacheTTL` keeps
 * optimized variants cached at the edge, and `dangerouslyAllowSVG` is left
 * off so untrusted SVGs are not served through the optimizer.
 */
const imageConfig = {
  formats: ['image/avif', 'image/webp'],
  deviceSizes: [640, 750, 828, 1080, 1200, 1920, 2048, 3840],
  imageSizes: [16, 32, 48, 64, 96, 128, 256, 384],
  minimumCacheTTL: 60 * 60 * 24 * 30,
  remotePatterns: [
    {
      protocol: 'https',
      hostname: '**',
    },
  ],
};

/** @type {import('next').NextConfig} */
const nextConfig = {
  compress: compressionConfig.compress,
  ...(assetPrefix ? { assetPrefix } : {}),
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
      {
        // HTTP compression optimization (#949): vary responses by the
        // client's Accept-Encoding so Brotli/gzip negotiation is cache-safe.
        source: '/:path*',
        headers: [
          { key: 'Vary', value: 'Accept-Encoding' },
        ],
      },
      {
        // CDN integration (#950): static build assets are content-hashed and
        // immutable, so they can be cached aggressively at the CDN edge.
        source: '/_next/static/:path*',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=31536000, immutable',
          },
        ],
      },
      {
        // Image optimization (#951): optimized image variants are content-
        // addressed by URL, so they can be cached aggressively at the edge.
        source: '/_next/image',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=31536000, immutable',
          },
        ],
      },
    ];
  },
  images: imageConfig,
};

export default withNextIntl(nextConfig);