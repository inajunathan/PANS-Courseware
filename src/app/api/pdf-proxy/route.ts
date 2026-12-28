import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/**
 * CORS pre-flight handler for inline PDF streaming proxy
 */
export async function OPTIONS() {
  return new NextResponse(null, {
    status: 200,
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
      "Access-Control-Allow-Headers": "*",
    },
  });
}

function inferInlineContentType(urlPath: string, upstreamType: string | null): string {
  const clean = urlPath.split("?")[0].split("#")[0].toLowerCase();
  if (clean.endsWith(".pdf")) return "application/pdf";
  if (clean.endsWith(".png")) return "image/png";
  if (clean.endsWith(".jpg") || clean.endsWith(".jpeg")) return "image/jpeg";
  if (clean.endsWith(".webp")) return "image/webp";
  if (clean.endsWith(".svg")) return "image/svg+xml";
  if (clean.endsWith(".gif")) return "image/gif";
  if (clean.endsWith(".pptx")) {
    return "application/vnd.openxmlformats-officedocument.presentationml.presentation";
  }
  if (clean.endsWith(".pptm")) {
    return "application/vnd.ms-powerpoint.presentation.macroEnabled.12";
  }
  if (clean.endsWith(".ppt")) return "application/vnd.ms-powerpoint";
  if (clean.endsWith(".docx")) {
    return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  }
  if (clean.endsWith(".doc")) return "application/msword";
  // GitHub Releases returns application/octet-stream — default to application/pdf so browsers render inline
  if (!upstreamType || upstreamType.includes("octet-stream")) {
    return "application/pdf";
  }
  return upstreamType;
}

/**
 * Inline PDF Streaming Proxy for GitHub Releases & CDN PDFs.
 *
 * GitHub Releases serves uploaded assets with `Content-Type: application/octet-stream` and
 * `Content-Disposition: attachment`, which forces browsers to download instead of viewing inline.
 * This proxy follows GitHub's redirect, overrides headers to `Content-Type: application/pdf` +
 * `Content-Disposition: inline`, and adds CORS headers for pdfjs-dist rendering.
 */
export async function GET(request: NextRequest) {
  const searchParams = request.nextUrl.searchParams;
  let targetUrl = searchParams.get("url");

  const b64 = searchParams.get("b64");
  if (b64) {
    try {
      targetUrl = Buffer.from(b64, "base64").toString("utf8");
    } catch {
      // ignore
    }
  }

  if (!targetUrl) {
    const rawSearch = request.nextUrl.search;
    const urlIdx = rawSearch.indexOf("url=");
    if (urlIdx !== -1) {
      targetUrl = rawSearch.slice(urlIdx + 4);
    }
  } else {
    const rawSearch = request.nextUrl.search;
    const urlIdx = rawSearch.indexOf("url=");
    if (urlIdx !== -1) {
      const rawAfter = rawSearch.slice(urlIdx + 4);
      if (rawAfter.startsWith("http") && rawAfter.length > targetUrl.length) {
        targetUrl = rawAfter;
      }
    }
  }

  if (!targetUrl) {
    return new NextResponse("Missing url query parameter", { status: 400 });
  }

  try {
    const decodedUrl = decodeURIComponent(targetUrl);
    const urlObj = new URL(decodedUrl);

    // Permitted storage domains (GitHub Releases + GitHub CDN + legacy public URLs)
    const isAllowedHost =
      urlObj.hostname === "github.com" ||
      urlObj.hostname.endsWith(".github.com") ||
      urlObj.hostname.endsWith("githubusercontent.com") ||
      urlObj.hostname.includes("mozilla.github.io") ||
      urlObj.hostname.includes("vercel.app") ||
      urlObj.hostname.includes("supabase.co");

    if (!isAllowedHost) {
      return new NextResponse("Host not permitted by PDF streaming proxy", {
        status: 403,
      });
    }

    const upstreamResponse = await fetch(urlObj.href, {
      redirect: "follow",
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) PANS-Courseware-Hub/2.0",
        Accept: "application/pdf,application/octet-stream,*/*",
      },
    });

    if (!upstreamResponse.ok) {
      return new NextResponse(
        `Upstream PDF fetch failed (HTTP ${upstreamResponse.status})`,
        { status: upstreamResponse.status }
      );
    }

    const contentType = inferInlineContentType(
      urlObj.pathname,
      upstreamResponse.headers.get("content-type")
    );
    const contentLength = upstreamResponse.headers.get("content-length");
    const safeFilename = (urlObj.pathname.split("/").pop() || "document.pdf").replace(
      /[^a-zA-Z0-9._-]/g,
      "_"
    );

    const headers: Record<string, string> = {
      "Content-Type": contentType,
      "Content-Disposition": `inline; filename="${safeFilename}"`,
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
      "Cache-Control":
        "public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800",
    };

    if (contentLength) {
      headers["Content-Length"] = contentLength;
    }

    return new NextResponse(upstreamResponse.body, {
      status: 200,
      headers,
    });
  } catch (error: any) {
    return new NextResponse(`PDF Streaming Proxy Error: ${error.message}`, {
      status: 500,
    });
  }
}
