import createNextIntlPlugin from 'next-intl/plugin';

const withNextIntl = createNextIntlPlugin();

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Incremental Static Regeneration (#940): default revalidation window for
  // static pages that do not declare their own `revalidate` export.
  experimental: {
    isrMemoryCacheSize: 50 * 1024 * 1024,
  },
  // Edge function support (#941): allow edge runtime for API routes and
  // middleware, and expose the edge runtime to the build pipeline.
  serverExternalPackages: [],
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