// Site-wide checks (tests 9–11 of the brief).
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { test, expect } = require("@playwright/test");
const { ROOT, sitePages, setup, base } = require("../helpers");

const pages = sitePages();

test("9 · every page has Cookie Settings, Privacy Policy and Imprint in the footer", async ({ context, page }) => {
  await setup(context, {});
  for (const p of pages) {
    await page.goto(base(false) + "/" + p);
    const footer = page.locator("footer").last();
    await expect(footer.locator("a[data-cookie-settings]"), p).toHaveCount(1);
    await expect(footer.locator('a[href$="privacy-policy.html"]', { hasText: "Privacy" }), p).toHaveCount(1);
    await expect(footer.locator('a[href$="imprint.html"]', { hasText: "Imprint" }), p).toHaveCount(1);
  }
});

test("10 · cookie tables on the privacy policy equal the cookie list in consent-config.js", async ({ context, page }) => {
  // the config, read straight from the file
  const sandbox = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, "assets/consent-config.js"), "utf8"), sandbox);
  const cfg = sandbox.window.PAF_CONSENT_CONFIG;
  await setup(context, {});
  await page.goto(base(false) + "/privacy-policy.html");
  const tables = await page.$$eval("table.cookie-table", (ts) => ts.map((t) => ({
    category: t.dataset.category,
    head: [...t.querySelectorAll("thead th")].map((th) => th.textContent.trim()),
    rows: [...t.querySelectorAll("tbody tr")].map((tr) => [...tr.cells].map((td) => td.textContent.trim().replace(/\s+/g, " "))),
  })));
  expect(tables.map((t) => t.category)).toEqual(cfg.categories.map((c) => c.id));
  for (const cat of cfg.categories) {
    const t = tables.find((x) => x.category === cat.id);
    expect(t.head).toEqual([cfg.text.colCookie, cfg.text.colService, cfg.text.colDuration, cfg.text.colDescription]);
    expect(t.rows).toEqual(cat.cookies.map((c) => [c.name, c.service, c.duration, c.description]));
  }
  // and the dialog renders exactly the same rows
  await page.locator(".pc-banner [data-pc=settings]").click();
  const dialogRows = await page.$$eval(".pc-dialog table tbody tr", (trs) => trs.map((tr) => [...tr.cells].map((td) => td.textContent.trim())));
  expect(dialogRows).toEqual(cfg.categories.flatMap((c) => c.cookies.map((k) => [k.name, k.service, k.duration, k.description])));
});

test("11 · no page uses localStorage/sessionStorage or loads anything from another domain", async ({ context, page }) => {
  await context.addInitScript(() => {
    window.__storage = [];
    for (const n of ["localStorage", "sessionStorage"]) {
      const d = Object.getOwnPropertyDescriptor(window, n);
      Object.defineProperty(window, n, { configurable: true, get() { window.__storage.push(n); return d.get.call(window); } });
    }
  });
  // One page at a time, so the budget grows with the site; "networkidle" is best effort only:
  // since Playwright 1.64 a page with a streaming video may never count as idle.
  test.setTimeout(30000 + pages.length * 15000);
  const net = await setup(context, {});
  for (const p of pages) {
    await context.clearCookies();
    await page.goto(base(false) + "/" + p, { waitUntil: "load" });
    await page.mouse.wheel(0, 20000);   // also lets lazy images and videos start loading
    await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => window.__storage), p).toEqual([]);
  }
  expect(net.external).toEqual([]);
});

test("12 · nav and footer are identical on every page (they are copied per page, so nothing may drift)", async () => {
  // read straight from the files; 404.html uses root-relative links and the current page carries aria-current — both are normalized
  const norm = (s) => s.replace(/(href|src)="\//g, '$1="').replace(/ aria-current="page"/g, "").replace(/\s+/g, " ").trim();
  const part = (html, re) => { const m = html.match(re); return m ? norm(m[0]) : null; };
  const NAV = /<nav class="nav-pill"[\s\S]*?<\/nav>/, FOOTER = /<footer class="site-footer">[\s\S]*?<\/footer>/;
  const ref = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  for (const p of pages) {
    const html = fs.readFileSync(path.join(ROOT, p), "utf8");
    if (!html.includes('class="site-footer"')) continue;   // dev-only helper pages without site chrome
    expect(part(html, NAV), p + " nav").toBe(part(ref, NAV));
    expect(part(html, FOOTER), p + " footer").toBe(part(ref, FOOTER));
  }
});
