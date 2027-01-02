// The /check page: reads the form, asks the endpoint or checks in the browser, shows the answer.
// Everything shown is untrusted, so it goes in as text nodes, never as HTML.
import type { CheckedClaim, CheckResponse, NothingToCheck, Problem, QuoteCheck } from "./claims.ts";

type Child = Node | string | undefined | false;
function el(tag: string, props: Record<string, string> = {}, ...children: Child[]): HTMLElement {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) node.setAttribute(name, value);
  node.append(...children.filter((child): child is Node | string => Boolean(child)));
  return node;
}

/** A link for http(s) only; anything else stays text. */
function link(url: string): HTMLElement {
  const safe = URL.canParse(url) && /^https?:$/.test(new URL(url).protocol);
  return safe
    ? el("a", { href: new URL(url).href, rel: "noopener noreferrer nofollow ugc", target: "_blank" }, url)
    : el("span", {}, url || "no address");
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en")} ${n === 1 ? one : many}`;

/** Where the quotes were looked for. */
type Place = "on the source page" | "in the text you pasted";

/** The result in words. "Found", never "true": a quote on a page does not prove the page right. */
function label(check: QuoteCheck, claim: CheckedClaim, place: Place): { text: string; tone: string } {
  const found = check.status === "verified" || check.status === "still_stated";
  // A quote that is there but does not state the fact's value is no support for the fact.
  if (found && claim.value_in_quote === false) return { text: "The quote does not say this", tone: "bad" };
  // Code can match a fact's words with its quote. Whether a quote supports a sentence is for the reader.
  if (found && claim.kind === "sentence") return { text: `Quote found ${place}`, tone: "partial" };
  if (found) return { text: `Found ${place}`, tone: "good" };
  if (check.status === "gone") return { text: `Not found ${place}`, tone: "bad" };
  return { text: "Could not check", tone: "unknown" };
}

function quoteItem(check: QuoteCheck, claim: CheckedClaim, place: Place): HTMLElement {
  const { text, tone } = label(check, claim, place);
  const day = check.read_at && /^\d{4}-\d{2}-\d{2}/.exec(check.read_at)?.[0];
  return el(
    "li",
    {},
    el("p", { class: "status" }, el("strong", { class: `badge ${tone}` }, text), ` ${check.message}`),
    check.quote && el("blockquote", {}, el("mark", {}, check.quote)),
    el("p", { class: "source" }, link(check.url), day ? `, first read ${day}` : "")
  );
}

function claimItem(claim: CheckedClaim, place: Place): HTMLElement {
  return el(
    "li",
    {},
    el(
      "p",
      { class: "claim" },
      claim.label ? el("span", { class: "label" }, `${claim.label.replaceAll("_", " ")}: `) : "",
      claim.text
    ),
    claim.value_in_quote === false &&
      el("p", { class: "warning" }, "The quote is real, but it does not contain this, so it does not back the fact."),
    el("ul", { class: "quotes" }, ...claim.checks.map((check) => quoteItem(check, claim, place)))
  );
}

function summaryLine(result: CheckResponse, place: Place): string {
  const held = (claim: CheckedClaim) =>
    claim.value_in_quote !== false && claim.checks.every(({ status }) => /^(verified|still_stated)$/.test(status));
  const count = (kind: CheckedClaim["kind"], one: string, many: string) => {
    const claims = result.claims.filter((claim) => claim.kind === kind);
    return claims.length > 0 && `${claims.filter(held).length} of ${plural(claims.length, one, many)}`;
  };
  const facts = count("fact", "fact", "facts");
  const sentences = count("sentence", "summary sentence", "summary sentences");
  return [facts && `${facts} found ${place}.`, sentences && `Quotes found for ${sentences}.`].filter(Boolean).join(" ");
}

function tokenTable({ tokens, pages, facts_first }: CheckResponse, inBrowser: boolean): HTMLElement {
  const row = (name: string, count: number | null) =>
    el(
      "tr",
      {},
      el("th", { scope: "row" }, name),
      el("td", {}, count === null ? "not read" : count.toLocaleString("en"))
    );
  const of = inBrowser ? "the text you pasted" : `${pages.read} of ${plural(pages.total, "source page")} read`;
  return el(
    "section",
    { "aria-labelledby": "check-tokens" },
    el("h2", { id: "check-tokens" }, "What an agent reads"),
    el(
      "p",
      {},
      `The size of the same source in three forms, from ${of}. Facts first leaves out everything that is not a fact, a summary sentence or its quote.`
    ),
    el(
      "table",
      {},
      el(
        "thead",
        {},
        el("tr", {}, el("th", { scope: "col" }, "Form"), el("th", { scope: "col" }, "Tokens (estimate)"))
      ),
      el(
        "tbody",
        {},
        row("Page as HTML", tokens.html),
        row("Page text as plain Markdown", tokens.markdown),
        row("Facts first", tokens.facts_first)
      )
    ),
    el(
      "p",
      { class: "hint" },
      "Estimated at one token per four characters. Each page's text is cut at 100,000 characters."
    ),
    el("details", {}, el("summary", {}, "Show the facts-first text"), el("pre", { tabindex: "0" }, facts_first))
  );
}

/** Whose word it is: the host that served the object, which can describe a page on another host. */
function speakerLine({ speaker, page, object, source_url }: CheckResponse): HTMLElement | false {
  if (!speaker || !page || !object) return false;
  const source = source_url && URL.canParse(source_url) ? new URL(source_url).host : undefined;
  return el(
    "div",
    { class: "speaker" },
    el(
      "p",
      {},
      "These statements were published by ",
      el("strong", {}, speaker),
      source && source !== speaker ? `, about a page on ${source}. They are not that site's own words.` : "."
    ),
    el("p", { class: "source" }, "Page: ", link(page)),
    el("p", { class: "source" }, "Its Atomic Content Object: ", link(object))
  );
}

const HEADINGS: Record<NothingToCheck, string> = {
  no_object: "No facts file on this page",
  not_an_object: "No facts file on this page",
  invalid_object: "The facts file has mistakes",
  no_quotes: "Nothing to check in this facts file",
  unreadable: "The facts file could not be read",
};

/** An address with nothing to check is an answer, not a fault: say what was found and what to do. */
function renderProblem({ error, reason, page, object, details, help }: Problem & { error: string }): HTMLElement[] {
  const blocks = [
    el("h2", { id: "check-heading", tabindex: "-1" }, HEADINGS[reason as NothingToCheck] ?? "Nothing to check"),
    el("p", {}, error),
    (reason === "no_object" || reason === "not_an_object") &&
      el(
        "p",
        {},
        "An Atomic Content Object is a small file that lists a page's facts, each with the exact quote behind it. Most websites do not have one yet. This does not mean that anything on the page is wrong."
      ),
    details && details.length > 0 && el("ul", { class: "details" }, ...details.map((text) => el("li", {}, text))),
    page && el("p", { class: "source" }, "Page: ", link(page)),
    object && el("p", { class: "source" }, "File: ", link(object)),
    help && el("p", {}, el("a", { href: new URL(help).pathname }, "Is this your site? How to publish the file")),
  ];
  return blocks.filter((block): block is HTMLElement => block instanceof HTMLElement);
}

function render(result: CheckResponse, inBrowser: boolean): HTMLElement[] {
  const place: Place = inBrowser ? "in the text you pasted" : "on the source page";
  const group = (kind: CheckedClaim["kind"], heading: string) => {
    const claims = result.claims.filter((claim) => claim.kind === kind);
    return (
      claims.length > 0 && [
        el("h3", {}, heading),
        el("ul", { class: "claims" }, ...claims.map((claim) => claimItem(claim, place))),
      ]
    );
  };
  const blocks: (HTMLElement | false)[] = [
    el("h2", { id: "check-heading", tabindex: "-1" }, result.title ?? "Result"),
    speakerLine(result),
    el("p", {}, summaryLine(result, place)),
    el("p", { class: "hint" }, "Found means the source says it. It does not mean that the source is right."),
    ...(group("fact", "Facts") || []),
    ...(group("sentence", "Summary") || []),
    ...(result.unbacked.length > 0
      ? [el("h3", {}, "Summary text with no quote"), el("ul", {}, ...result.unbacked.map((text) => el("li", {}, text)))]
      : []),
    ...(result.warnings?.length
      ? [
          el("h3", {}, "Notes for the publisher"),
          el("ul", { class: "details" }, ...result.warnings.map((text) => el("li", {}, text))),
        ]
      : []),
    tokenTable(result, inBrowser),
  ];
  return blocks.filter((block): block is HTMLElement => block !== false);
}

/** The endpoint's answer when there is nothing to check at an address. */
class NothingFound extends Error {
  readonly problem: Problem & { error: string };
  constructor(problem: Problem & { error: string }) {
    super(problem.error);
    this.problem = problem;
  }
}

/** An address as people type it: "example.com/rooms" means https. */
const withScheme = (address: string) => (/^[a-z][a-z\d+.-]*:\/\//i.test(address) ? address : `https://${address}`);

async function askServer(body: unknown): Promise<CheckResponse> {
  const response = await fetch("/api/check", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (response.status === 429) throw new Error("Too many checks from your network. Wait a minute and try again.");
  const answer = await response.json().catch(() => ({ error: "The checker did not answer. Please try again." }));
  if (answer.reason && answer.page) throw new NothingFound(answer);
  if (!response.ok) throw new Error(answer.error ?? "The checker did not answer. Please try again.");
  return answer;
}

function start(form: HTMLFormElement): void {
  const field = (name: string) => form.elements.namedItem(name) as HTMLInputElement | HTMLTextAreaElement;
  const button = form.querySelector("button") as HTMLButtonElement;
  const status = document.getElementById("check-status") as HTMLElement;
  const results = document.getElementById("check-results") as HTMLElement;
  const mode = () => new FormData(form).get("mode") as "page" | "json" | "browser";

  const showFields = () => {
    for (const part of form.querySelectorAll<HTMLElement>("[data-modes]")) {
      const shown = (part.dataset["modes"] ?? "").split(" ").includes(mode());
      part.hidden = !shown;
      for (const input of part.querySelectorAll("input, textarea")) (input as HTMLInputElement).disabled = !shown;
    }
  };
  form.addEventListener("change", showFields);
  showFields();

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (button.getAttribute("aria-disabled") === "true") return;
    button.setAttribute("aria-disabled", "true");
    status.className = "";
    status.textContent = "Checking…";
    results.replaceChildren();
    try {
      const inBrowser = mode() === "browser";
      let result: CheckResponse;
      if (inBrowser) {
        const { checkInBrowser } = await import("./in-browser.ts");
        result = checkInBrowser(field("aco").value, field("page").value);
      } else if (mode() === "json") {
        const { parseJson } = await import("./claims.ts");
        result = await askServer({ aco: parseJson(field("aco").value) });
      } else {
        result = await askServer({ url: withScheme(field("url").value.trim()) });
      }
      results.replaceChildren(...render(result, inBrowser));
      status.textContent = "";
      document.getElementById("check-heading")?.focus();
    } catch (err: unknown) {
      if (err instanceof NothingFound) {
        results.replaceChildren(...renderProblem(err.problem));
        status.textContent = "";
        document.getElementById("check-heading")?.focus();
        return;
      }
      status.className = "error";
      status.textContent = err instanceof Error ? err.message : "Something went wrong. Please try again.";
    } finally {
      button.removeAttribute("aria-disabled");
    }
  });
}

const form = document.getElementById("check-form");
if (form instanceof HTMLFormElement) start(form);
