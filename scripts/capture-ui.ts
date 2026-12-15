/** Run on Boat against a running Worker. Example: bun run capture --base http://127.0.0.1:8788 */
import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";
import { strict as assert } from "node:assert";
import { parseArgs } from "node:util";

const { values } = parseArgs({ options: {
  base: { type: "string", default: "http://127.0.0.1:8788" },
  size: { type: "string", default: "1440x900" },
  theme: { type: "string", default: "light" },
  out: { type: "string", default: "out/ui" },
}});
const [width, height] = values.size.split("x").map(Number);
const colorScheme = values.theme === "dark" ? "dark" : "light";
const prefix = values.out + "/" + width + "-" + colorScheme + "-";
mkdirSync(values.out, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, args: ["--enable-unsafe-swiftshader"] });
try {
  const page = await browser.newPage({ viewport: { width, height }, colorScheme, hasTouch: width < 800 });
  page.setDefaultTimeout(15000);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", msg => { if (msg.type() === "error") errors.push(msg.text()); });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  // Sample the rendered geometry throughout a real click. A single jump
  // between two static states must not pass the normal-motion check.
  async function moveChoice(container: string, name: string, reduced = false) {
    const group = page.locator(container);
    const target = group.getByRole("button", {name, exact: true});
    const ink = group.locator(".mb-segment-ink, .mb-tabs-bar");
    const samples = await ink.evaluateHandle(element => {
      const frames = new Set<string>();
      let next: number;
      const sample = () => {
        const style = getComputedStyle(element);
        frames.add(element.matches(".mb-tabs-bar") ? style.transform : style.clipPath);
        next = requestAnimationFrame(sample);
      };
      sample();
      return () => { cancelAnimationFrame(next); return frames.size; };
    });
    await target.click();
    await page.waitForTimeout(650);
    const count = await samples.evaluate(stop => stop());
    await samples.dispose();
    assert.equal(await target.getAttribute("aria-pressed"), "true");
    assert.ok(reduced ? count === 2 : count > 2, name + " selection drew " + count + " distinct positions");
  }
  async function shot(name: string) {
    await page.evaluate(() => document.fonts.ready);
    const overflow = await page.locator("body, .workspace, .directory, .site-row, .panel, .cp-reader, .mb-segment, .mb-segment button, .topic-strip button, .community, .front-mast, .fs-graphic, .fs-evidence, .pledge-proof, .state-list, .visual-story, .story-reading-grid, .story-switch, .horizon, .front-stories, .shelf-filters, .questions, .q-nav, .q-register, .q-results, .q-study, .record-room, .record-item").evaluateAll(
      nodes => nodes.filter(n => n.clientWidth > 0 && n.scrollWidth > n.clientWidth + 2).map(n => n.className)
    );
    assert.deepEqual(overflow, [], name + " has horizontal overflow in " + overflow.join(", "));
    await page.screenshot({ path: prefix + name + ".png", animations: "disabled" });
  }
  await page.goto(values.base);
  const print = page.locator("svg.atlas-print");
  await print.waitFor();
  await page.locator(".front-stories .front-question svg").first().waitFor();
  assert.match(await page.locator("h1").innerText(), /your community\?/);
  assert.equal(await print.locator("[data-state]").count(), 51);
  const front = page.locator(".front-stories");
  await front.locator(".shelf-browse").waitFor();
  await shot("home");
  await page.locator(".q-axis button").last().focus();
  await page.keyboard.press("Home");
  assert.equal(await page.locator(".q-axis button").first().getAttribute("aria-pressed"), "true");
  assert.ok(await page.locator(".q-axis small").evaluateAll(nodes=>nodes.every(n=>n.getBoundingClientRect().height<20)));
  await moveChoice(".q-tabs", "What did they promise?");
  await page.getByRole("searchbox",{name:"Search projects and plans"}).fill("14-HQJTC-028 jobs");
  await page.locator(".q-menu button").first().click();
  await button("Check for results").click();
  assert.equal(await page.locator(".q-results button").count(),5);
  assert.match(await page.locator(".q-study").innerText(), /84 jobs/);
  await shot("verified");
  await page.getByLabel("Filter targets by state").selectOption("TX");
  await page.locator('.q-results [data-status="missed"]:is(button)').click();
  assert.match(await page.locator(".q-study").innerText(), /Fort Worth/);
  await shot("audit");
  await page.getByLabel("Filter targets by state").selectOption("");
  await button("Browse source records").click();
  await button("Social posts").click();
  await page.locator(".record-item summary").first().click();
  assert.ok(await page.locator(".record-item[open] a[target=_blank]").count());
  assert.ok(await page.locator(".record-item summary span:nth-child(2)").evaluateAll(nodes=>nodes.every(n=>n.getBoundingClientRect().width>150)));
  await shot("accounts");
  await page.goto(values.base);
  await front.locator(".shelf-browse").waitFor();
  await front.locator(".shelf-browse").click();
  await front.locator(".shelf-filters").waitFor();
  await front.getByRole("button",{name:"Wider trends"}).click();
  await front.locator('a[href*="story="]').first().click();
  await page.locator(".visual-story").waitFor();
  assert.ok(await page.locator(".story-actions a").count());
  await shot("context");
  await page.goBack();
  await front.getByRole("button",{name:"Local stories"}).click();
  await front.getByRole("searchbox").fill("West Des Moines");
  await front.locator('a[href*="story="]').first().click();
  await page.locator(".visual-story").waitFor();
  await page.goBack();
  await front.getByRole("searchbox").fill("");
  await shot("collection");
  await front.locator('a[href="/?impact=loudoun"]').click();
  await moveChoice(".fs-graphic .mb-segment", "FY 2023");
  assert.equal(await page.locator(".fs-scale strong").textContent(), "$24.64");
  await button("How the county counted it").click();
  assert.equal(await page.locator(".fs-evidence a").count(), 2);
  await shot("receipts");
  await page.keyboard.press("Escape");
  await page.goBack();
  await front.locator('a[href="/?impact=prince-william"]').click();
  const months = page.locator(".fs-months button");
  assert.equal(await months.count(), 12);
  await months.nth(5).focus();
  await page.keyboard.press("Home");
  assert.equal(await months.first().getAttribute("aria-pressed"), "true");
  await shot("bills");
  await page.goBack();
  await front.locator('a[href="/?impact=richland"]').click();
  await moveChoice(".fs-graphic .mb-segment", "2024 plan");
  assert.match(await page.locator("h1").innerText(), /over 500 jobs/);
  await button("Did they deliver?").click();
  await page.locator(".pledges summary").first().click();
  assert.ok(await page.locator(".pledges details[open] .pledge-proof a").count() >= 2);
  await shot("commitment");
  await page.goBack();
  await button("Find your county or state").click();
  const picker = page.getByRole("dialog").getByRole("combobox");
  await picker.fill("01001");
  await picker.press("Enter");
  await page.locator(".region-head").waitFor();
  assert.match(await page.locator("h1").innerText(), /Autauga County/);
  await page.locator(".front-crumbs").getByText("Alabama").click();
  await page.locator(".state-list input").fill("Autauga");
  assert.equal(await page.locator(".state-list a").count(),1);
  await button("Find a place").click();
  await picker.fill("West Des Moines");
  await picker.press("Enter");
  const bars = page.locator(".visual-story .story-bars button");
  await bars.first().waitFor();
  assert.ok(await bars.evaluateAll(nodes => nodes.every((node, i) => {
    const box = node.getBoundingClientRect();
    return box.width >= 36 && (!i || box.left >= nodes[i-1].getBoundingClientRect().right);
  })), "Annual chart needs distinct, usable targets");
  await bars.first().click();
  await shot("water-history");
  await page.locator(".front-crumbs").getByText("United States").click();
  await button("Pause landscape animation").click();
  await page.locator(".horizon-print img").evaluate(async img => {
    await (img as HTMLImageElement).decode();
    if (!(img as HTMLImageElement).naturalWidth) throw new Error("Missing artwork");
  });
  await shot("landscape");
  await button("Play landscape animation").click();
  await page.locator(".front-topics").getByRole("link",{name:"Power use"}).click();
  await page.locator(".impact-main").waitFor();
  assert.equal((await page.locator("h1").innerText()).trim(), "United States");
  assert.equal(await print.locator("[data-state]").count(), 51);
  const figures = await page.locator(".local-counts strong").allTextContents();
  const [sites, power, water] = figures.map(text => Number(text.replaceAll(",", "")));
  assert.ok(sites > power && power > 0 && sites > water && water > 0);
  assert.equal(await print.locator(".pinprint").evaluateAll(pins =>
    pins.reduce((n,p) => n + (p.getAttribute("d")?.match(/M/g)?.length ?? 0), 0)), sites);
  await shot("national-power");
  await moveChoice(".topic-strip", "Water use");
  await print.locator('[data-state="CO"]').click();
  await page.locator(".place-outline").waitFor();
  assert.equal((await page.locator("h1").innerText()).trim(), "Colorado");
  assert.equal(await button("Water use").getAttribute("aria-pressed"), "true");
  await shot("state");
  await page.locator(".area-heading").getByRole("link", {name:"United States", exact:true}).click();
  await print.locator('[data-state="AL"]').focus();
  await page.keyboard.press("ArrowRight");
  assert.equal(await print.locator(":focus").getAttribute("data-state"), "AK");
  await page.getByRole("link", {name:"Site map", exact:true}).click();
  await page.locator(".atlas-map canvas").waitFor();
  await page.locator(".site-link").first().waitFor();
  await page.waitForTimeout(1400);
  await shot("map");
  assert.equal(await page.locator(".legend-count b").first().evaluate(b => Number(b.firstChild?.textContent?.replaceAll(",", ""))), power);
  await page.locator(".legend button").click();
  await page.locator(".legend-guide").waitFor();
  await page.keyboard.press("Escape");
  await page.locator(".legend-guide").waitFor({state:"hidden"});
  const overview = new URL(page.url()).searchParams;
  await page.locator(".site-link").first().click();
  await page.waitForTimeout(1200);
  await button("All results").click();
  await page.waitForTimeout(900);
  const restored = new URL(page.url()).searchParams;
  for (const key of ["lat", "lng", "z"]) assert.ok(Math.abs(Number(overview.get(key)) - Number(restored.get(key))) < 0.02, "Moved on return: "+key);
  if (width < 620) {
    await button("Map credits").click();
    await button("Show Hawaii").click();
    await page.waitForTimeout(650);
    assert.ok(Number(new URL(page.url()).searchParams.get("lng")) < -150);
    await button("Reset map").click();
    await page.waitForTimeout(650);
  }
  await button("Data coverage and totals").click();
  await shot("coverage");
  await page.keyboard.press("Escape");
  for (const lens of ["Water", "Grid", "Updates", "Power"]) {
    await moveChoice(".lenses", lens);
    if (lens === "Water") assert.match(await page.locator(".site-link").first().innerText(), /gal/);
    if (lens === "Grid") assert.match(await page.locator(".site-link").first().innerText(), /Pending/);
    await shot(lens.toLowerCase());
  }
  await button("Power").press("End");
  assert.equal(await button("Updates").getAttribute("aria-pressed"), "true");
  await button("Updates").press("ArrowRight");
  assert.equal(await button("Power").getAttribute("aria-pressed"), "true");
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.evaluate(() => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  await moveChoice(".lenses", "Water", true);
  await moveChoice(".lenses", "Power", true);
  await page.emulateMedia({reducedMotion:"no-preference"});
  await button("Filters").click();
  await page.getByRole("combobox", { name: "Water figures" }).selectOption("yes");
  await shot("filters");
  await page.getByRole("button", { name: /^Show [\d,]+ sites/ }).click();
  assert.equal(await page.locator(".results-bar h1").innerText(), water.toLocaleString("en-US") + " sites");
  await button("Reset").click();
  await page.locator(".pin").first().click();
  await page.locator(".pin").nth(1).click();
  await button("Compare sites").click();
  await page.getByRole("table").waitFor();
  await page.locator("table .cp-warning").first().waitFor();
  await page.locator("dialog .copy").waitFor();
  await page.waitForTimeout(950);
  await shot("compare");
  await page.reload();
  await page.getByRole("table").waitFor();
  await page.locator("dialog .cp-remove").first().click();
  assert.equal(await page.locator("dialog").count(), 0);
  await button("Clear comparison").click();
  const search = page.getByRole("searchbox");
  await search.fill("nonsense123unmatched");
  await button("Clear search and filters").click();
  await search.fill("Richland");
  await page.waitForTimeout(700);
  await shot("search");
  await page.locator(".site-link").filter({ hasText: "Hyperion" }).first().click();
  await page.getByText("Nearby conditions", {exact:true}).click();
  await page.waitForTimeout(800);
  await shot("record");
  const url = page.url();
  assert.ok(url.includes("facility=meta-richland"));
  await page.reload();
  await page.getByText("Nearby conditions", {exact:true}).waitFor();
  await button("All results").click();
  assert.equal(await search.inputValue(), "Richland");
  await button("Download sites").click();
  const download = page.waitForEvent("download");
  await page.getByRole("link", {name: "CSV"}).click();
  assert.equal((await download).suggestedFilename(), "cloudpost-campuses.csv");
  await button("Close").click();
  await page.locator(".utilities .pill").click();
  await page.locator(".cp-feeds").waitFor();
  await shot("filings");
  await page.evaluate(() => document.fonts.ready);
  await page.locator(".cp-live .mb-segment button[aria-pressed=true]").waitFor();
  await moveChoice(".cp-live .mb-segment", "Regional grid");
  await page.locator(".cp-region").first().waitFor();
  await shot("grid-feed");
  await button("Close").click();
  await page.getByRole("button", {name:/^Theme:/}).click();
  assert.equal(await page.locator("html").getAttribute("data-mb-theme"), "light");
  assert.deepEqual(errors, []);
  console.log("Browser checks passed", prefix);
} finally {
  await browser.close();
}
