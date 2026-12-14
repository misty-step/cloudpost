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
  async function shot(name: string) {
    await page.evaluate(() => document.fonts.ready);
    const overflow = await page.locator("body, .workspace, .directory, .site-row, .panel, .cp-reader").evaluateAll(
      nodes => nodes.filter(n => n.clientWidth > 0 && n.scrollWidth > n.clientWidth + 2).map(n => n.className)
    );
    assert.deepEqual(overflow, [], name + " has horizontal overflow in " + overflow.join(", "));
    await page.screenshot({ path: prefix + name + ".png", animations: "disabled" });
  }
  await page.goto(values.base);
  await page.locator(".atlas-map canvas").waitFor();
  await page.locator(".site-link").first().waitFor();
  await page.waitForTimeout(1400);
  await shot("home");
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
    await button(lens).click();
    await page.waitForTimeout(450);
    assert.equal(await button(lens).getAttribute("aria-pressed"), "true");
    if (lens === "Water") assert.match(await page.locator(".site-link").first().innerText(), /gal/);
    if (lens === "Grid") assert.match(await page.locator(".site-link").first().innerText(), /Pending/);
    await shot(lens.toLowerCase());
  }
  await button("Filters").click();
  await page.getByRole("combobox", { name: "Water figures" }).selectOption("yes");
  await shot("filters");
  await page.getByRole("button", { name: /^Show [\d,]+ sites/ }).click();
  assert.ok((await page.locator(".site-row").count()) < 50);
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
  await button("Regional grid").click();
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
