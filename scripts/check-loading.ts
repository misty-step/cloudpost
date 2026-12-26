/** Against a production client build served by a local Worker, run bun scripts/check-loading.ts [base URL]. */
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const base = process.argv[2] ?? "http://127.0.0.1:8788";
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, args: ["--enable-unsafe-swiftshader"] });
try {
  for (const width of [1440, 390]) {
    const mobile = width === 390;
    const page = await browser.newPage({
      viewport: { width, height: mobile ? 844 : 900 }, hasTouch: mobile, isMobile: mobile,
    });
    const errors: string[] = [];
    const requests: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
    page.on("request", request => {
      const url = new URL(request.url());
      requests.push(url.pathname + url.search);
    });
    const button = (name: string) => page.getByRole("button", {name, exact:true});

    // The search and headline must work even when every API is still pending.
    let release!: () => void;
    const waiting = new Promise<void>(resolve => { release = resolve; });
    await page.route("**/api/**", async route => { await waiting; await route.continue(); });
    try {
      await page.goto(base, {waitUntil:"domcontentloaded"});
      await page.locator(".front-find input").focus();
      assert.match(await page.locator("h1").innerText(), /your community\?/);
      assert.doesNotMatch(await page.locator(".front-key").textContent() ?? "", /^0 sites/);
    } finally {
      release();
    }
    await page.locator(".shelf-browse").waitFor();
    await page.locator(".q-change").waitFor();
    await page.locator(".front-key").filter({hasText:/sites listed/}).waitFor({state:"attached"});
    assert.ok(requests.includes("/api/facilities?view=summary"));
    assert.deepEqual(requests.filter(path => /MapCanvas|maplibre|view=index|\/api\/(records|facilities\/)|^\/api\/(impact|stories)$/.test(path)), []);
    assert.equal(await page.locator('link[rel="modulepreload"][href*="react-dom"]').count(), 0);
    const sizes = await page.evaluate(() => {
      const bytes = {json:0, js:0, css:0};
      for (const entry of performance.getEntriesByType("resource") as PerformanceResourceTiming[]) {
        const path = new URL(entry.name).pathname;
        if (path.startsWith("/api/")) bytes.json += entry.decodedBodySize;
        else if (path.endsWith(".js")) bytes.js += entry.decodedBodySize;
        else if (path.endsWith(".css")) bytes.css += entry.decodedBodySize;
      }
      return bytes;
    });
    assert.ok(sizes.json > 0 && sizes.json < 500_000);

    const [geography] = await Promise.all([
      page.waitForResponse("**/data/us-map.geojson"),
      page.goto(new URL("/?map=1", base).href),
    ]);
    assert.ok(geography.ok());
    const canvas = await page.waitForSelector(".atlas-map canvas");
    const links = await page.locator(".mast .page-links a").evaluateAll(nodes => nodes.map(node => {
      const { left, right } = node.getBoundingClientRect();
      return { left, right, decoration: getComputedStyle(node).textDecorationLine };
    }));
    assert.equal(links.length, 2);
    assert.ok(links[1].left > links[0].right, "Map navigation links need space between them");
    assert.ok(links.every(link => link.decoration === "none"), "Map navigation should have no text underlines");
    for (const name of ["Water", "Grid", "Updates", "Power"]) await button(name).click();
    await button("Filters").click();
    await page.getByRole("combobox", {name:"Water figures"}).selectOption("yes");
    await page.getByRole("button", {name:/^Show [\d,]+ sites/}).click();
    await button("Reset").click();
    for (const mode of ["satellite","usgs","vector"]) {
      await page.getByRole("combobox", {name:"Base map"}).selectOption(mode);
    }
    assert.equal(requests.filter(path => path.startsWith("/api/facilities/")).length, 0);
    await page.locator(".site-link").filter({hasText:"Hyperion"}).first().click();
    await page.getByText("Nearby conditions", {exact:true}).waitFor();
    const id = new URL(page.url()).searchParams.get("facility");
    assert.ok(id);
    assert.deepEqual(requests.filter(path => path.startsWith("/api/facilities/")), ["/api/facilities/" + id]);
    await button("All results").click();
    await page.waitForTimeout(900); // allow the return flight and any replacement style requests to finish
    assert.ok(await canvas.evaluate(node => node === document.querySelector(".atlas-map canvas")));
    assert.equal(requests.filter(path => path === "/data/us-map.geojson").length, 1);
    assert.deepEqual(errors, []);
    console.log(width, "px passed, decoded homepage bytes", sizes);
    await page.close();
  }
} finally {
  await browser.close();
}
