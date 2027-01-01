// Final approved check for a static "Retry" screen. Adapt the selectors and
// expected result to a test fixture in your own repository.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const { chromium } = createRequire(import.meta.url)("playwright");
const directory = process.env.FOURLINE_VISUAL_DIR;
const capture = process.env.FOURLINE_VISUAL_CAPTURE;
const viewports = JSON.parse(process.env.FOURLINE_VISUAL_VIEWPORTS);
const frames = [];
const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
try {
  for (const [index, viewport] of viewports.entries()) {
    const page = await browser.newPage({ viewport, offline: true, deviceScaleFactor: 1 });
    page.setDefaultTimeout(3000);
    await page.goto(pathToFileURL(resolve("index.html")).href);
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      "Horizontal overflow at " + viewport.width + "px",
    );
    await page.keyboard.press("Tab");
    const retry = page.getByRole("button", { name: "Retry" });
    assert.ok(
      await retry.evaluate((e) => e === document.activeElement),
      "Retry must receive focus",
    );
    await page.keyboard.press("Enter");
    await page.getByRole("status").filter({ hasText: "Saved" }).waitFor();
    await page.screenshot({
      path: join(directory, "viewport-" + index + ".png"),
      animations: "disabled",
    });
    frames.push({
      ...viewport,
      interactions: [
        "No horizontal overflow",
        "Tab focused Retry",
        "Enter on Retry displayed Saved",
      ],
    });
    await page.close();
  }
  writeFileSync(join(directory, "manifest.json"), JSON.stringify({ capture, frames }));
} finally {
  await browser.close();
}
