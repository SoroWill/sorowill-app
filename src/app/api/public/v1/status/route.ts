import { NextResponse } from "next/server";

/**
 * Critical assets that should be pushed/preloaded to the client.
 * HTTP/2 Server Push (or Link preload as a fallback) reduces
 * round-trip latency for these resources, improving first paint.
 */
export const PUSH_ASSETS: ReadonlyArray<{ path: string; as: string }> = [
  { path: "/fonts/inter-var.woff2", as: "font" },
  { path: "/styles/critical.css", as: "style" },
  { path: "/scripts/app.js", as: "script" },
];

/**
 * Build RFC 8288 Link header values for HTTP/2 Server Push / preload.
 * `rel=preload` is used as the broadly supported resource hint; servers
 * with HTTP/2 push enabled can upgrade these to push streams.
 */
export function buildPushLinkHeader(
  assets: ReadonlyArray<{ path: string; as: string }> = PUSH_ASSETS,
): string {
  return assets
    .map(({ path, as }) => `<${path}>; rel=preload; as=${as}`)
    .join(", ");
}

export type CompressionFormat = "br" | "gzip" | "identity";

/**
 * Detect the best supported compression format from an Accept-Encoding
 * header. Brotli is preferred over gzip when both are advertised.
 */
export function detectCompressionFormat(
  acceptEncoding: string | null | undefined,
): CompressionFormat {
  if (!acceptEncoding) return "identity";

  const encodings = acceptEncoding
    .split(",")
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean);

  const supports = (name: string) =>
    encodings.some((enc) => {
      const [token, ...params] = enc.split(";").map((p) => p.trim());
      if (token !== name) return false;
      const q = params.find((p) => p.startsWith("q="));
      return !q || parseFloat(q.slice(2)) > 0;
    });

  if (supports("br")) return "br";
  if (supports("gzip")) return "gzip";
  return "identity";
}

/**
 * Select a compression level for the detected format. Brotli supports
 * 0-11 (default 4 for dynamic responses); gzip supports 1-9 (default 6).
 */
export function selectCompressionLevel(format: CompressionFormat): number {
  switch (format) {
    case "br":
      return 4;
    case "gzip":
      return 6;
    default:
      return 0;
  }
}

export function GET(request?: Request) {
  const linkHeader = buildPushLinkHeader();
  const acceptEncoding = request?.headers.get("accept-encoding");
  const format = detectCompressionFormat(acceptEncoding);
  const level = selectCompressionLevel(format);

  const headers: Record<string, string> = {
    Link: linkHeader,
    "Content-Encoding": format,
    "X-Compression-Level": String(level),
    Vary: "Accept-Encoding",
  };

  return NextResponse.json(
    {
      status: "ok",
      push: {
        enabled: true,
        assets: PUSH_ASSETS.map((a) => a.path),
      },
      compression: {
        format,
        level,
      },
    },
    {
      status: 200,
      headers,
    },
  );
}
