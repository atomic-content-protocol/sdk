// The /check page: reads the form, asks the endpoint or checks in the browser, shows the answer.
// Everything shown is untrusted, so it goes in as text nodes, never as HTML.
import type { CheckedClaim, CheckResponse, QuoteCheck } from "./claims.ts";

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

function label(check: QuoteCheck, claim: CheckedClaim): { text: string; tone: string } {
  // A quote that holds but does not state the fact's value is no support for the fact.
  const found = check.status === "verified" || check.status === "still_stated";
  if (found && claim.value_in_quote === false) return { text: "Not backed", tone: "bad" };
  if (check.status === "verified") return { text: "Verified", tone: "good" };
  if (check.status === "gone") return { text: "Not found on the page now", tone: "bad" };
  if (check.status === "cannot_check") return { text: "Cannot check", tone: "unknown" };
  return check.basis === "quote" ? { text: "Quote found", tone: "partial" } : { text: "Still stated", tone: "partial" };
}

function quoteItem(check: QuoteCheck, claim: CheckedClaim): HTMLElement {
  const { text, tone } = label(check, claim);
  const day = check.read_at && /^\d{4}-\d{2}-\d{2}/.exec(check.read_at)?.[0];
  return el(
    "li",
    {},
    el("p", { class: "status" }, el("strong", { class: `badge ${tone}` }, text), ` ${check.message}`),
    check.quote && el("blockquote", {}, el("mark", {}, check.quote)),
    el("p", { class: "source" }, link(check.url), day ? `, first read ${day}` : "")
  );
}

function claimItem(claim: CheckedClaim): HTMLElement {
  return el(
    "li",
    {},
    el("p", { class: "claim" }, claim.label ? el("span", { class: "label" }, `${claim.label}: `) : "", claim.text),
    claim.value_in_quote === false &&
      el("p", { class: "warning" }, "The quote does not contain this value, so it does not back the fact."),
    el("ul", { class: "quotes" }, ...claim.checks.map((check) => quoteItem(check, claim)))
  );
}

function summaryLine(result: CheckResponse): string {
  const counts = new Map<string, number>();
  for (const claim of result.claims) {
    for (const check of claim.checks) {
      const { text } = label(check, claim);
      counts.set(text, (counts.get(text) ?? 0) + 1);
    }
  }
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  const parts = [...counts].map(([text, n]) => `${n} ${text.toLowerCase()}`);
  return `${plural(total, "quote")} checked: ${parts.join(", ")}.`;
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

function render(result: CheckResponse, inBrowser: boolean): HTMLElement[] {
  const group = (kind: CheckedClaim["kind"], heading: string) => {
    const claims = result.claims.filter((claim) => claim.kind === kind);
    return claims.length > 0 && [el("h3", {}, heading), el("ul", { class: "claims" }, ...claims.map(claimItem))];
  };
  const blocks: (HTMLElement | false)[] = [
    el("h2", { id: "check-heading", tabindex: "-1" }, result.title ?? "Result"),
    result.card_url ? el("p", { class: "source" }, "Card: ", link(result.card_url)) : false,
    el("p", {}, summaryLine(result)),
    ...(group("fact", "Facts") || []),
    ...(group("sentence", "Summary") || []),
    ...(result.unbacked.length > 0
      ? [el("h3", {}, "Summary text with no quote"), el("ul", {}, ...result.unbacked.map((text) => el("li", {}, text)))]
      : []),
    tokenTable(result, inBrowser),
  ];
  return blocks.filter((block): block is HTMLElement => block !== false);
}

async function askServer(body: unknown): Promise<CheckResponse> {
  const response = await fetch("/api/check", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (response.status === 429) throw new Error("Too many checks from your network. Wait a minute and try again.");
  const answer = await response.json().catch(() => ({ error: "The checker did not answer. Please try again." }));
  if (!response.ok) throw new Error(answer.error ?? "The checker did not answer. Please try again.");
  return answer;
}

function start(form: HTMLFormElement): void {
  const field = (name: string) => form.elements.namedItem(name) as HTMLInputElement | HTMLTextAreaElement;
  const button = form.querySelector("button") as HTMLButtonElement;
  const status = document.getElementById("check-status") as HTMLElement;
  const results = document.getElementById("check-results") as HTMLElement;
  const mode = () => new FormData(form).get("mode") as "card" | "json" | "browser";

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
        result = await askServer({ url: field("url").value.trim() });
      }
      results.replaceChildren(...render(result, inBrowser));
      status.textContent = "";
      document.getElementById("check-heading")?.focus();
    } catch (err: unknown) {
      status.className = "error";
      status.textContent = err instanceof Error ? err.message : "Something went wrong. Please try again.";
    } finally {
      button.removeAttribute("aria-disabled");
    }
  });
}

const form = document.getElementById("check-form");
if (form instanceof HTMLFormElement) start(form);
