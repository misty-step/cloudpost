import { expect, test } from "bun:test";
import { readFileSync, existsSync } from "node:fs";

test("the published design contract exactly matches the local Manaburn source", () => {
  const tokens = readFileSync("src/client/styles/tokens.css", "utf8");
  expect(readFileSync("intent/design/DESIGN.md", "utf8").split("```css\n")[1].split("```")[0]).toEqual(tokens);
  for (const [, file] of tokens.matchAll(/url\('(.+?)'\)/g)) {
    expect(existsSync("src/client/styles/" + file)).toBeTrue();
  }
});
