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
    let documents = 0;
    const assets = new Map<string, string>();
    page.on("response", response => {
      const path = new URL(response.url()).pathname;
      if (path.startsWith("/assets/")) assets.set(path, response.headers()["cache-control"] ?? "");
      if (response.request().resourceType() === "document") {
        documents++;
        if (response.headers()["cache-control"]?.includes("immutable")) errors.push("Immutable HTML");
      }
    });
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

    // Hold the atlas chunk. Neither the index nor MapLibre may wait on it.
    let releaseAtlas!: () => void;
    const pending = new Promise<void>(resolve => { releaseAtlas = resolve; });
    await page.route("**/assets/Atlas-*.js", async route => {
      await pending;
      await route.continue();
    }, {times:1});
    try {
      await Promise.all([
        page.waitForRequest("**/assets/Atlas-*.js"),
        page.waitForRequest("**/assets/maplibre-*.js"),
        page.waitForRequest("**/api/facilities?view=index"),
        page.goto(new URL("/?map=1", base).href, { waitUntil: "domcontentloaded" }),
      ]);
    } finally {
      releaseAtlas();
    }
    const geography = await page.waitForResponse("**/data/us-map.geojson");
    assert.ok(geography.ok());
    const canvas = await page.waitForSelector(".atlas-map canvas");
    const links = await page.locator(".mast .page-links a").evaluateAll(nodes => nodes.map(node => {
      const { left, right } = node.getBoundingClientRect();
      return { left, right, decoration: getComputedStyle(node).textDecorationLine };
    }));
    assert.equal(links.length, 2);
    assert.ok(links[1].left > links[0].right, "Map navigation links need space between them");
    assert.ok(links.every(link => link.decoration === "none"), "Map navigation should have no text underlines");
    const results = page.locator(".results");
    await results.evaluate(node => { node.scrollTop = 720; });
    for (const name of ["Water", "Grid", "Updates", "Power"]) {
      await button(name).click();
      assert.equal(await results.evaluate(node => node.scrollTop), 720, name + " moved the list");
    }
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
    // The app scrolls its own panes, so window.scrollY alone misses jumps.
    await results.evaluate(node => { node.scrollTop = 720; });
    await page.getByRole("link", {name:"Community impact"}).click();
    await page.locator(".q-change").waitFor();
    const question = button("What did they promise?");
    await question.evaluate(node => node.scrollIntoView({block:"center"}));
    const reading = page.locator(".community");
    const top = await reading.evaluate(node => node.scrollTop);
    assert.ok(top > 0);
    await question.click();
    await page.locator(".q-menu").waitFor();
    assert.equal(await reading.evaluate(node => node.scrollTop), top);
    await page.getByRole("link", {name:"Site map", exact:true}).click();
    await page.locator(".atlas-map canvas").waitFor();
    await page.goBack();
    await page.locator(".q-menu").waitFor();
    assert.equal(await reading.evaluate(node => node.scrollTop), top);
    await page.goBack();
    await results.waitFor();
    assert.equal(await results.evaluate(node => node.scrollTop), 720);
    assert.equal(documents, 2, "Only the two explicit page.goto calls should fetch HTML");
    assert.ok(assets.size > 0);
    for (const [path, cache] of assets) {
      assert.match(cache, /max-age=31536000/, path);
      assert.match(cache, /immutable/, path);
    }
    await page.getByRole("link", {name:"Community impact"}).click();
    await button("About").click();
    await page.getByRole("link", {name:"Search source records"}).click();
    await page.locator(".record-room").waitFor();
    assert.equal(await page.locator("dialog[open]").count(), 0);
    // An HTML fallback in place of JSON must allow an in-place retry.
    await page.route("**/api/facilities?view=index", route =>
      route.fulfill({ contentType:"text/html", body:"<html></html>" }), {times:1});
    await page.getByRole("link", {name:"Site map", exact:true}).click();
    await button("Try again").click();
    await results.waitFor();
    assert.equal(documents, 2, "Retry replaced the document");
    assert.deepEqual(errors, []);
    console.log(width, "px passed, decoded homepage bytes", sizes);
    await page.close();
  }
} finally {
  await browser.close();
}
