import { readFile } from "node:fs/promises";
import { chromium } from "playwright";
import type { UiMap } from "./types.js";

const DEFAULT_MAX_PAGES = 60;
const DEFAULT_MAX_ELEMENTS = 500;

export interface CrawlOptions {
  authStatePath?: string | undefined;
  seedRoutes?: string[] | undefined;
  /** Stop after this many pages. Default 60. */
  maxPages?: number | undefined;
  /** Record at most this many elements per page. Default 500. */
  maxElements?: number | undefined;
}

export async function crawlUi(target: string, options: CrawlOptions = {}): Promise<UiMap> {
  const browser = await chromium.launch();
  const context = await browser.newContext(
    options.authStatePath === undefined
      ? {}
      : { storageState: JSON.parse(await readFile(options.authStatePath, "utf8")) },
  );
  const page = await context.newPage();
  const origin = new URL(target).origin;

  let calls: UiMap["pages"][number]["calls"] = [];
  page.on("response", (response) => {
    const request = response.request();
    const type = request.resourceType();
    if (type !== "xhr" && type !== "fetch") return;
    if (new URL(response.url()).origin !== origin) return;
    calls.push({
      method: request.method(),
      path: new URL(response.url()).pathname,
      status: response.status(),
    });
  });

  const seen = new Set<string>();
  const base = target.replace(/\/$/, "");
  const queue = [
    canonical(target),
    ...(options.seedRoutes ?? []).map((r) => canonical(`${base}/#/${r.replace(/^[#/]+/, "")}`)),
  ];
  const pages: UiMap["pages"] = [];
  const notes: string[] = [];
  const maxPages = options.maxPages ?? DEFAULT_MAX_PAGES;
  const maxElements = options.maxElements ?? DEFAULT_MAX_ELEMENTS;

  while (queue.length > 0 && pages.length < maxPages) {
    const url = queue.shift();
    if (url === undefined || seen.has(url)) continue;
    seen.add(url);

    calls = [];
    try {
      await page.goto(url, { waitUntil: "networkidle", timeout: 30_000 });
    } catch {
      notes.push(`Could not load ${url} during the crawl.`);
      continue;
    }

    const elements = await page.evaluate((limit: number) => {
      const selectors = {
        forElement(el: Element): string {
          const testId = el.getAttribute("data-testid");
          if (testId) {
            const selector = `[data-testid=${CSS.escape(testId)}]`;
            if (document.querySelectorAll(selector).length === 1) return selector;
          }
          if (el.id) {
            const selector = `#${CSS.escape(el.id)}`;
            if (document.querySelectorAll(selector).length === 1) return selector;
          }
          const parent = el.parentElement;
          if (!parent) return el.localName;
          const siblings = [...parent.children].filter((child) => child.localName === el.localName);
          const child = siblings.length === 1 ? el.localName : `${el.localName}:nth-of-type(${siblings.indexOf(el) + 1})`;
          return `${selectors.forElement(parent)} > ${child}`;
        },
      };
      const nodes = [...document.querySelectorAll(
        'button, a[href], input:not([type=hidden]), select, textarea, [contenteditable=true], summary, ' +
        ':is([role=button], [role=link], [role=checkbox], [role=radio], [role=switch], [role=combobox], ' +
        '[role=listbox], [role=option], [role=textbox], [role=tab], [role=slider], [role=spinbutton], ' +
        '[role=menuitem], [role=menuitemcheckbox], [role=menuitemradio])',
      )].filter((el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility === "visible");
      return { total: nodes.length, items: nodes.slice(0, limit).map((el) => ({
        role: el.getAttribute("role") ?? el.tagName.toLowerCase(),
        name:
          el.getAttribute("aria-label") ||
          Array.from((el as HTMLInputElement).labels ?? []).map((label) => label.textContent?.trim()).join(" ").trim() ||
          el.getAttribute("placeholder") ||
          (el.textContent ?? "").trim().slice(0, 60),
        selector: selectors.forElement(el),
      })) };
    }, maxElements);

    if (elements.total > maxElements) notes.push(`${url} shows ${elements.total} controls. The crawl recorded ${maxElements}.`);
    const pageUrl = canonical(page.url());
    pages.push({ url: pageUrl, title: await page.title(), elements: elements.items, calls: dedupe(calls) });

    const links = await page.evaluate((o) => {
      const anchors = [...document.querySelectorAll("a[href]")];
      const hashRouted = anchors.some((a) => (a.getAttribute("href") ?? "").startsWith("#/"));
      const sameOrigin = anchors
        .map((a) => URL.parse(a.getAttribute("href") ?? "", document.baseURI))
        .filter((url) => url?.origin === o)
        .map((url) => url!.href);
      const routed = [...document.querySelectorAll("[routerlink], [ng-reflect-router-link]")]
        .map((e) => e.getAttribute("routerlink") ?? e.getAttribute("ng-reflect-router-link") ?? "")
        .filter((r) => r.startsWith("/"))
        .map((r) => (hashRouted ? `${o}/#${r}` : `${o}${r}`));
      return [...sameOrigin, ...routed];
    }, origin);

    for (const link of links) {
      const clean = canonical(link);
      if (!seen.has(clean)) queue.push(clean);
    }
  }

  await browser.close();
  if (queue.some((url) => !seen.has(url))) notes.push(`The crawl stopped at the ${maxPages}-page limit.`);
  return { target, crawledAt: new Date().toISOString(), pages, notes };
}

export function canonical(url: string): string {
  const parsed = new URL(url);
  parsed.search = "";
  parsed.pathname = parsed.pathname.replace(/\/+$/, "");
  parsed.hash = parsed.hash.startsWith("#/")
    ? parsed.hash.replace(/\/+$/, "")
    : "";
  return parsed.toString();
}

function dedupe(calls: UiMap["pages"][number]["calls"]): UiMap["pages"][number]["calls"] {
  const seen = new Set<string>();
  return calls.filter((c) => {
    const key = `${c.method} ${c.path}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { parseArgs } = await import("node:util");
  const { writeFile, readFile: read } = await import("node:fs/promises");
  const { values } = parseArgs({
    options: {
      url: { type: "string" },
      out: { type: "string" },
      auth: { type: "string" },
      routes: { type: "string" },
      "max-pages": { type: "string" },
      "max-elements": { type: "string" },
    },
  });
  if (values.url === undefined || values.out === undefined) {
    process.stderr.write(
      "usage: tsx scripts/crawl.ts --url <url> --out <file> [--auth <auth.json>] " +
        "[--routes <routes.json>] [--max-pages <n>] [--max-elements <n>]\n",
    );
    process.exit(1);
  }
  const seedRoutes =
    values.routes === undefined
      ? undefined
      : (JSON.parse(await read(values.routes, "utf8")) as string[]);

  const num = (v: string | undefined): number | undefined =>
    v === undefined ? undefined : Number(v);
  const map = await crawlUi(values.url, {
    authStatePath: values.auth,
    seedRoutes,
    maxPages: num(values["max-pages"]),
    maxElements: num(values["max-elements"]),
  });
  await writeFile(values.out, JSON.stringify(map, null, 2), "utf8");
  process.stderr.write(
    `${map.pages.length} pages, ${map.pages.flatMap((p) => p.calls).length} API calls -> ${values.out}\n`,
  );
  const cap = num(values["max-pages"]) ?? DEFAULT_MAX_PAGES;
  if (map.pages.length >= cap) {
    process.stderr.write(
      `warning: hit the ${cap}-page cap, so the crawl may be incomplete. Raise it with --max-pages.\n`,
    );
  }
}
