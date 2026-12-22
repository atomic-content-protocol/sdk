import { describe, expect, it } from "vitest";
import { decodeHtmlEntities } from "./html-entities.js";

describe("decodeHtmlEntities", () => {
  it.each([
    ["&quot;", '"'],
    ["&amp;", "&"],
    ["&#x27;", "'"],
    ["&#X27;", "'"],
    ["&nbsp;", "\u00a0"],
    ["&#8217;", "\u2019"],
    ["&lt;&gt;", "<>"],
    ["&#32;", " "],
    ["&#8594;", "\u2192"],
    ["&#8211;", "\u2013"],
    ["&reg;", "\u00ae"],
    ["&rsquo;", "\u2019"],
    ["&apos;", "'"],
    ["&#39;", "'"],
    ["&eacute;&Uuml;&yuml;", "\u00e9\u00dc\u00ff"],
    ["&Omega;&sigmaf;&euro;&hellip;&mdash;", "\u03a9\u03c2\u20ac\u2026\u2014"],
    ["&lang;&rang;", "\u27e8\u27e9"],
    ["&#x1F600;", "\u{1F600}"],
  ])("decodes %s", (input, expected) => {
    expect(decodeHtmlEntities(input)).toBe(expected);
  });

  it("reads numeric C1 references as Windows-1252, as browsers do", () => {
    expect(decodeHtmlEntities("&#150;&#147;&#148;&#128;")).toBe("\u2013\u201c\u201d\u20ac");
  });

  it("replaces invalid code points with U+FFFD", () => {
    expect(decodeHtmlEntities("&#0;&#xD800;&#x110000;&#99999999999;")).toBe("\uFFFD\uFFFD\uFFFD&#99999999999;");
  });

  it("leaves unknown names and bare ampersands alone", () => {
    expect(decodeHtmlEntities("&notanentity; AT&T & co &amp")).toBe("&notanentity; AT&T & co &amp");
  });

  it("decodes in one pass", () => {
    expect(decodeHtmlEntities("&amp;lt;script&amp;gt;")).toBe("&lt;script&gt;");
  });

  it("stays fast on hostile input", () => {
    const t0 = performance.now();
    decodeHtmlEntities("&#".repeat(200_000) + "&a".repeat(200_000) + "&#x".repeat(200_000));
    expect(performance.now() - t0).toBeLessThan(1_000);
  });
});
