/**
 * Server-side YouTube view count fetcher.
 *
 * 1. If YOUTUBE_API_KEY is configured, uses the official YouTube Data API v3
 *    (fast batching up to 50 IDs/call, works reliably on serverless IPs & unlisted videos).
 * 2. Otherwise (or for any IDs not returned), falls back to reading public YouTube
 *    watch-page metadata (`viewCount` / `interactionCount`).
 *
 * Results are cached in-memory for 10 minutes to minimize external requests.
 */

const YOUTUBE_ID_REGEX = /^[a-zA-Z0-9_-]{11}$/;
const CACHE_TTL_MS = 10 * 60 * 1000;

interface CacheEntry {
  views: number;
  expiresAt: number;
}

const viewCountCache = new Map<string, CacheEntry>();

async function fetchViaYouTubeDataApi(
  ids: string[],
  apiKey: string
): Promise<Record<string, number>> {
  const result: Record<string, number> = {};

  // Batch up to 50 IDs per request per YouTube Data API v3 limits
  for (let i = 0; i < ids.length; i += 50) {
    const batch = ids.slice(i, i + 50);
    const url = new URL("https://www.googleapis.com/youtube/v3/videos");
    url.searchParams.set("part", "statistics");
    url.searchParams.set("id", batch.join(","));
    url.searchParams.set("key", apiKey);

    try {
      const res = await fetch(url.toString(), {
        signal: AbortSignal.timeout(6000),
        next: { revalidate: 300 },
      });
      if (!res.ok) continue;

      const json = await res.json();
      for (const item of json?.items || []) {
        const count = Number(item?.statistics?.viewCount);
        if (item?.id && Number.isFinite(count) && count >= 0) {
          result[item.id] = count;
        }
      }
    } catch {
      // Fall through to metadata fallback
    }
  }

  return result;
}

async function fetchSingleViaWatchPage(videoId: string): Promise<number | null> {
  try {
    const res = await fetch(`https://www.youtube.com/watch?v=${videoId}`, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
        "Accept-Language": "en-US,en;q=0.9",
      },
      signal: AbortSignal.timeout(6000),
      cache: "no-store",
    });

    if (!res.ok) return null;
    const html = await res.text();

    // 1. JSON player response: "viewCount":"12345"
    const jsonMatch = html.match(/"viewCount"\s*:\s*"(\d+)"/);
    if (jsonMatch?.[1]) {
      const count = Number(jsonMatch[1]);
      if (Number.isFinite(count) && count >= 0) return count;
    }

    // 2. Schema.org meta tag: <meta itemprop="interactionCount" content="12345">
    const metaMatch = html.match(
      /itemprop=["']interactionCount["'][^>]*content=["'](\d+)["']/i
    );
    if (metaMatch?.[1]) {
      const count = Number(metaMatch[1]);
      if (Number.isFinite(count) && count >= 0) return count;
    }
  } catch {
    return null;
  }

  return null;
}

export async function fetchYouTubeViewCounts(
  rawIds: string[]
): Promise<Record<string, number>> {
  const uniqueIds = Array.from(
    new Set(
      rawIds
        .map((id) => id.trim())
        .filter((id) => YOUTUBE_ID_REGEX.test(id))
    )
  ).slice(0, 50);

  if (uniqueIds.length === 0) return {};

  const now = Date.now();
  const resolved: Record<string, number> = {};
  const missing: string[] = [];

  for (const id of uniqueIds) {
    const cached = viewCountCache.get(id);
    if (cached && cached.expiresAt > now) {
      resolved[id] = cached.views;
    } else {
      missing.push(id);
    }
  }

  if (missing.length === 0) {
    return resolved;
  }

  const apiKey = process.env.YOUTUBE_API_KEY?.trim();
  const stillMissing: string[] = [];

  if (apiKey) {
    const apiCounts = await fetchViaYouTubeDataApi(missing, apiKey);
    for (const id of missing) {
      if (typeof apiCounts[id] === "number") {
        resolved[id] = apiCounts[id];
        viewCountCache.set(id, {
          views: apiCounts[id],
          expiresAt: now + CACHE_TTL_MS,
        });
      } else {
        stillMissing.push(id);
      }
    }
  } else {
    stillMissing.push(...missing);
  }

  if (stillMissing.length > 0) {
    const fallbackResults = await Promise.all(
      stillMissing.map(async (id) => ({
        id,
        views: await fetchSingleViaWatchPage(id),
      }))
    );

    for (const { id, views } of fallbackResults) {
      if (typeof views === "number") {
        resolved[id] = views;
        viewCountCache.set(id, {
          views,
          expiresAt: now + CACHE_TTL_MS,
        });
      }
    }
  }

  return resolved;
}
