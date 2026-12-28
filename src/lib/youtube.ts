/**
 * Helpers for parsing YouTube URLs (standard, youtu.be, Shorts, Live, Embed, Mobile)
 * and producing embed & thumbnail URLs.
 */

const YOUTUBE_ID_REGEX = /^[a-zA-Z0-9_-]{11}$/;

export function extractYouTubeVideoId(url?: string | null): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed) return null;

  // Bare 11-char video ID
  if (YOUTUBE_ID_REGEX.test(trimmed)) {
    return trimmed;
  }

  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.replace(/^www\./i, '').replace(/^m\./i, '').toLowerCase();

    if (host === 'youtu.be') {
      const id = parsed.pathname.split('/').filter(Boolean)[0];
      return id && YOUTUBE_ID_REGEX.test(id) ? id : null;
    }

    if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
      // Standard watch URL: ?v=VIDEO_ID
      const vParam = parsed.searchParams.get('v');
      if (vParam && YOUTUBE_ID_REGEX.test(vParam)) {
        return vParam;
      }

      // Path-based URLs: /embed/ID, /shorts/ID, /live/ID, /v/ID
      const segments = parsed.pathname.split('/').filter(Boolean);
      if (
        segments.length >= 2 &&
        ['embed', 'shorts', 'live', 'v'].includes(segments[0].toLowerCase()) &&
        YOUTUBE_ID_REGEX.test(segments[1])
      ) {
        return segments[1];
      }
    }
  } catch {
    // Fallback regex for slightly malformed URLs
    const match = trimmed.match(
      /(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/|v\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/
    );
    if (match?.[1]) return match[1];
  }

  return null;
}

export function getYouTubeEmbedUrl(
  url?: string | null,
  options: { autoplay?: boolean } = {}
): string | null {
  const id = extractYouTubeVideoId(url);
  if (!id) return null;

  const params = new URLSearchParams({
    rel: '0',
    modestbranding: '1',
  });
  if (options.autoplay) {
    params.set('autoplay', '1');
  }
  return `https://www.youtube.com/embed/${id}?${params.toString()}`;
}

export function getYouTubeWatchUrl(url?: string | null): string | null {
  const id = extractYouTubeVideoId(url);
  if (id) return `https://www.youtube.com/watch?v=${id}`;
  return url?.trim() || null;
}

export function getYouTubeThumbnailUrl(
  url?: string | null,
  fallback = 'https://images.unsplash.com/photo-1532187863486-abf9dbad1b69?auto=format&fit=crop&w=800&q=80'
): string {
  const id = extractYouTubeVideoId(url);
  if (id) {
    return `https://img.youtube.com/vi/${id}/hqdefault.jpg`;
  }
  return fallback;
}
