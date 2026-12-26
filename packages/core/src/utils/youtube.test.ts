import { describe, expect, it } from "vitest";
import { extractPageFromHtml, isExtractionTooThin } from "./fetch-url.js";
import { computeContentHash } from "./hash.js";
import { isYouTubeVideoUrl, youtubeVideo } from "./youtube.js";

// What a plain fetch of a watch page reads: the same footer for every video.
const FOOTER =
  "About Press Copyright Contact us Creators Advertise Developers Terms Privacy Policy &amp; Safety How YouTube works Test new features";

const DESCRIPTION = [
  "Tour a four-bedroom home with a screened porch and a two-car garage.",
  "Listed at $450,000. Open house Saturday, 1 to 4 pm.",
  'Questions? Call the office. Braces {like these} and "quotes" stay as written.',
  "The kitchen was renovated last year with quartz counters, a gas range and a walk-in pantry, and the primary suite opens onto the back deck.",
  "The lot backs onto a wooded greenway with a walking trail, and the elementary school is a ten-minute walk away.",
].join("\n");

function watchPage(
  details: Record<string, unknown> | null,
  opts: { head?: string; pageDataFirst?: boolean } = {}
): string {
  const player = details
    ? `var ytInitialPlayerResponse = {"responseContext":{},"videoDetails":${JSON.stringify(details)},"streamingData":{}};`
    : "";
  // Page data can mention the same key in another shape before the player data.
  const pageData = opts.pageDataFirst ? 'var ytInitialData = {"videoDetails":"not an object here"};' : "";
  return `<!DOCTYPE html><html><head>${opts.head ?? ""}</head><body>
    <script>${pageData}${player}</script>
    <div id="footer"><a>${FOOTER.split(" ").join("</a> <a>")}</a></div>
  </body></html>`;
}

const VIDEO_A = {
  videoId: "aaaaaaaaaaa",
  title: "123 Oak Street walkthrough",
  author: "Example Realty",
  shortDescription: DESCRIPTION,
};
const VIDEO_B = {
  videoId: "bbbbbbbbbbb",
  title: "45 Pine Lane, sold",
  author: "Example Realty",
  shortDescription: DESCRIPTION.replace("four", "three"),
};

describe("YouTube video pages", () => {
  it("read the video's title, channel and description, not the footer", () => {
    const page = extractPageFromHtml(watchPage(VIDEO_A), "https://www.youtube.com/watch?v=aaaaaaaaaaa");
    expect(page.text).toBe(`123 Oak Street walkthrough\n\nBy Example Realty\n\n${DESCRIPTION}`);
    expect(page.text).not.toContain("Copyright");
    expect(page.title).toBe("123 Oak Street walkthrough");
    expect(page.description?.startsWith("Tour a four-bedroom home")).toBe(true);
    expect(isExtractionTooThin(page.text, page.title)).toBe(false);
  });

  it("give two videos two different texts and hashes, where the footer gave both the same", () => {
    const a = extractPageFromHtml(watchPage(VIDEO_A), "https://www.youtube.com/watch?v=aaaaaaaaaaa");
    const b = extractPageFromHtml(watchPage(VIDEO_B), "https://www.youtube.com/watch?v=bbbbbbbbbbb");
    expect(computeContentHash(a.text)).not.toBe(computeContentHash(b.text));

    // Before: the same page read as a non-video URL extracts to the footer alone, identical for both.
    const fa = extractPageFromHtml(watchPage(VIDEO_A), "https://example.com/a");
    const fb = extractPageFromHtml(watchPage(VIDEO_B), "https://example.com/b");
    expect(fa.text).toBe(fb.text);
    expect(isExtractionTooThin(fa.text, fa.title)).toBe(true);
  });

  it("keep the page's own og:title and description when the head carries them", () => {
    const head = '<meta property="og:title" content="Page title"><meta name="description" content="Page description">';
    const page = extractPageFromHtml(watchPage(VIDEO_A, { head }), "https://www.youtube.com/watch?v=aaaaaaaaaaa");
    expect(page.title).toBe("Page title");
    expect(page.description).toBe("Page description");
  });

  it("prefer the video's title to a <title> suffixed with - YouTube, and keep the page description on one line", () => {
    const head = "<title>123 Oak Street walkthrough - YouTube</title>";
    const page = extractPageFromHtml(watchPage(VIDEO_A, { head }), "https://www.youtube.com/watch?v=aaaaaaaaaaa");
    expect(page.title).toBe("123 Oak Street walkthrough");
    expect(page.description).not.toMatch(/\n/);
    expect(page.description?.length).toBeLessThanOrEqual(300);
  });

  it("skip a same-named key that is not the video object", () => {
    const html = watchPage(VIDEO_A, { pageDataFirst: true });
    expect(youtubeVideo(html, "https://www.youtube.com/watch?v=aaaaaaaaaaa")?.title).toBe("123 Oak Street walkthrough");
  });

  it("leave a video with only a title thin, so no summary is written from it", () => {
    const page = extractPageFromHtml(
      watchPage({ videoId: "c", title: "Short clip", author: "Someone" }),
      "https://www.youtube.com/shorts/cccccccc"
    );
    expect(page.text).toBe("Short clip\n\nBy Someone");
    expect(isExtractionTooThin(page.text, page.title)).toBe(true);
  });

  it("fall back to normal extraction when the player data is missing, cut off or not JSON", () => {
    const url = "https://www.youtube.com/watch?v=aaaaaaaaaaa";
    const footerOnly = extractPageFromHtml(watchPage(null), url).text;
    expect(footerOnly).toContain("Copyright");
    expect(youtubeVideo('<script>"videoDetails":{"title": oops}</script>', url)).toBeUndefined();
    expect(youtubeVideo('<script>"videoDetails":{"title":"x"', url)).toBeUndefined();
  });

  it("only apply to YouTube watch, shorts and live pages", () => {
    expect(isYouTubeVideoUrl("https://www.youtube.com/watch?v=x")).toBe(true);
    expect(isYouTubeVideoUrl("https://m.youtube.com/watch?v=x")).toBe(true);
    expect(isYouTubeVideoUrl("https://youtube.com/shorts/abc_DEF-1")).toBe(true);
    expect(isYouTubeVideoUrl("https://www.youtube.com/live/abc")).toBe(true);
    expect(isYouTubeVideoUrl("https://www.youtube.com/@channel")).toBe(false);
    expect(isYouTubeVideoUrl("https://www.youtube.com/results?search_query=x")).toBe(false);
    expect(isYouTubeVideoUrl("https://notyoutube.com/watch?v=x")).toBe(false);
    expect(isYouTubeVideoUrl("https://www.youtube.com.evil.example/watch?v=x")).toBe(false);
    expect(isYouTubeVideoUrl("not a url")).toBe(false);
    expect(youtubeVideo(watchPage(VIDEO_A), "https://example.com/watch?v=x")).toBeUndefined();
  });
});
