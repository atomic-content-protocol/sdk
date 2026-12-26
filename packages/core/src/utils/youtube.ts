/**
 * YouTube watch pages render client-side: a plain fetch sees only the site
 * footer ("About Press Copyright …"), the same text for every video, so every
 * video extracted to the same body and the same content hash. The HTML does
 * carry the video's own data in `ytInitialPlayerResponse.videoDetails`; this
 * reads title, channel and description from it.
 */

/** Hosts that serve a watch page (youtu.be redirects to one before we get here). */
const YOUTUBE_HOSTS = new Set(["www.youtube.com", "youtube.com", "m.youtube.com", "music.youtube.com"]);

/** A watch, shorts or live page, which is the only kind that carries one video. */
const VIDEO_PATH = /^\/(watch|shorts\/[\w-]+|live\/[\w-]+)\/?$/;

/** Where a watch page's player data names the video. */
const MARKER = '"videoDetails":';

/** Bound on the object scanned, well above a real `videoDetails` (a few KB, keywords and thumbnails included). */
const MAX_DETAILS_CHARS = 200_000;

export interface YouTubeVideo {
  title: string;
  author?: string;
  description?: string;
}

/** True for a YouTube URL that names one video. */
export function isYouTubeVideoUrl(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  return YOUTUBE_HOSTS.has(parsed.hostname.toLowerCase()) && VIDEO_PATH.test(parsed.pathname);
}

/**
 * The JSON object that starts at `start` (which must be `{`), found by matching
 * braces outside strings. Returns undefined when it does not close within the bound.
 */
function objectAt(text: string, start: number): string | undefined {
  let depth = 0;
  let inString = false;
  const end = Math.min(text.length, start + MAX_DETAILS_CHARS);
  for (let i = start; i < end; i++) {
    const c = text[i];
    if (inString) {
      if (c === "\\") i++;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return text.slice(start, i + 1);
  }
  return undefined;
}

const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);

/**
 * The video's title, channel and description from a YouTube watch page's
 * embedded player data, or undefined when the URL is not a video page or the
 * data is missing or unreadable (the caller then extracts the page as usual).
 */
export function youtubeVideo(html: string, url: string): YouTubeVideo | undefined {
  if (!isYouTubeVideoUrl(url)) return undefined;
  // The key can appear more than once (player data, page data); take the first
  // occurrence that parses into a video with a title.
  for (let at = html.indexOf(MARKER); at !== -1; at = html.indexOf(MARKER, at + MARKER.length)) {
    const video = videoAt(html, at + MARKER.length);
    if (video) return video;
  }
  return undefined;
}

function videoAt(html: string, from: number): YouTubeVideo | undefined {
  const open = html.indexOf("{", from);
  if (open === -1 || open - from > 4) return undefined;
  const json = objectAt(html, open);
  if (!json) return undefined;
  let details: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(json);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return undefined;
    details = parsed as Record<string, unknown>;
  } catch {
    return undefined;
  }
  const title = str(details["title"]);
  if (!title) return undefined;
  const author = str(details["author"]);
  const description = str(details["shortDescription"]);
  return { title, ...(author ? { author } : {}), ...(description ? { description } : {}) };
}

/**
 * The text a summary of the video is written from: title, channel, then the
 * description as the uploader wrote it (line breaks kept). It is JSON, not
 * HTML, so it is never entity-decoded.
 */
export function youtubeVideoText(video: YouTubeVideo): string {
  return [video.title, video.author ? `By ${video.author}` : undefined, video.description]
    .filter((s): s is string => Boolean(s))
    .join("\n\n");
}
