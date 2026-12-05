import assert from "node:assert/strict";
import { chromium } from "playwright";
import { startPhaseTwoSite } from "../site/serve-phase-two-site.mjs";
import { checkTerrainComponentPilot } from "./terrain-component-pilot.mjs";

const backend = process.argv[2];
assert(
  backend === "webgpu" || backend === "webgl2",
  "Pass webgpu or webgl2 as the expected renderer backend",
);

const site = await startPhaseTwoSite();
const { appOrigin, rendererOrigin } = site;
let browser;
try {
  browser = await chromium.launch({
    ...(process.env.TRIODE_BROWSER && { channel: process.env.TRIODE_BROWSER }),
    args:
      backend === "webgpu"
        ? [
            "--enable-unsafe-webgpu",
            "--enable-features=Vulkan",
            "--use-angle=vulkan",
            "--disable-vulkan-surface",
          ]
        : ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
  });
  await checkTerrainComponentPilot(browser, appOrigin, {
    splitSite: { rendererOrigin, galleryPath: "/triode/docs/latest/" },
    selectedBackend(url) {
      if (backend === "webgl2") url.searchParams.set("backend", "webgl2");
      return url;
    },
    checkRenderer(rendering) {
      assert.equal(rendering?.backend, backend);
      if (backend === "webgpu")
        assert.equal(rendering.adapter.isFallbackAdapter, false);
    },
    waitForCueStatus(page, previous) {
      return page.waitForFunction(
        (previous) => {
          const status = document.getElementById("status")?.textContent;
          return status?.startsWith("Scene committed") && status !== previous;
        },
        previous,
        { timeout: 30_000 },
      );
    },
    async runCueBlock(editor, source, marker) {
      const offset = source.indexOf(marker);
      assert.notEqual(offset, -1, `Missing cue: ${marker}`);
      await editor.fill(source);
      await editor.evaluate(
        (input, cursor) => input.setSelectionRange(cursor, cursor),
        offset,
      );
      await editor.press("Alt+Enter");
    },
  });
} finally {
  await browser?.close();
  await site.stop();
}
