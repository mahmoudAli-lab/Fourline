# Browser evidence for UI, UX and accessibility reviews

Fourline normally reviews source changes. Enable browser evidence on a trusted project to test a real interaction and inspect how the result renders. The last approved check captures one screenshot per viewport. The UI reviewer looks for visual issues, UX checks the user journey, and accessibility compares observed keyboard behavior with the markup.

This option runs a **supervised host check** using the project's own browser tool. It requires a trusted test fixture with synthetic data. Docker and autonomous execution do not support this host integration. Keep those jobs separate.

## Try a keyboard retry flow

1. In a disposable npm project, install Playwright as a development dependency, install Chromium and copy [browser-check.mjs](../examples/browser-check.mjs) to the project root. Set `CHROME_BIN` to an existing Chromium executable if needed.

   ```sh
   npm install --save-dev playwright
   npx playwright install chromium
   ```

2. Save this fixture as `index.html`. Commit it, the script, package manifest and lockfile. Ignore `node_modules/`. Set up Fourline with `fourline init`.

   ```html
   <!doctype html>
   <button onclick="document.querySelector('output').value='Saved'">Retry</button>
   <output></output>
   ```

3. Merge these keys into `.fourline/config.json`. Preserve the other generated settings. Use the existing checks for your project and put the capture script last. This example installs dependencies inside the fresh worktree.

   ```json
   {
     "version": 2,
     "visual": {
       "viewports": [
         { "width": 390, "height": 844 },
         { "width": 1280, "height": 720 }
       ]
     },
     "checks": [["npm", "ci"], ["node", "browser-check.mjs"]],
     "roleProviders": {
       "ui": "manual",
       "ux": "manual",
       "accessibility": "manual"
     }
   }
   ```

4. Start a new job. Review the story, plan, exact patch and commands before approving each step.

   ```sh
   fourline doctor
   fourline factory "Add a visible keyboard focus ring to Retry. Preserve the Saved status." --id retry --include index.html --include browser-check.mjs
   ```

5. The script opens the local fixture offline, tests horizontal overflow, tabs to Retry, presses Enter and waits for Saved. An assertion failure stops the check. Once it passes, each specialist receives the tested sizes and interaction results. For a manual prompt, inspect the listed files inside the private `visual-<capture>` folder under **Artifacts**. Attach the corresponding PNGs to an approved image-capable assistant along with the prompt. Save its response and use `fourline respond retry reply.txt` for each requested reply. Never claim a visual pass if you cannot examine the images.

The project controls the browser script and its assertions. Adapt the fixture, selectors and expected outcomes before using it on your own application. A screenshot cannot prove a keyboard action succeeded. Test those actions explicitly.

## Enable automatic image analysis

Use a vision-capable model on the [OpenAI or Anthropic direct API](providers.md#direct-apis). Choose `openai` or `anthropic` for the specialist routes above and set the corresponding API credentials and model before creating a job. CLI adapters and arbitrary command providers do not accept these attachments. Other roles can still use their usual providers.

**Screenshots can contain sensitive data.** Review the approved capture script and fixture before proceeding. To authorize transfer, set `FOURLINE_VISUAL_SHARE` in the operator's process environment to the approved provider name. For example, on a job paused at checks with OpenAI as the only visual provider, run this command in Bash after inspecting the patch.

```sh
FOURLINE_VISUAL_SHARE=openai fourline approve retry checks
```

Use a comma-separated list only if both providers are authorized. Supply consent again on commands that resume unfinished API reviews or rerun browser checks. Avoid persistent settings. Missing consent stops the operation. A project config cannot opt into automatic uploads by itself.

Each applicable review request sends the PNGs, viewport information and interaction summaries to that provider. Three separate reviews can incur three image charges. Treat screenshots, job artifacts and any reviewer summaries as private. Review generated PR text before publication. Uploaded data is subject to the selected provider's handling and account settings.

## Connect another browser tool

The final check gets three environment variables.

| Name | What the check should do |
| --- | --- |
| `FOURLINE_VISUAL_DIR` | Write all files here, outside the worktree. Use a new capture on each run. |
| `FOURLINE_VISUAL_CAPTURE` | Copy this unique run identifier into the manifest. |
| `FOURLINE_VISUAL_VIEWPORTS` | Parse the JSON array of 1–4 distinct CSS viewport sizes. Keep their order. |

Write `viewport-0.png`, `viewport-1.png` and so on. Capture at device scale 1 with matching dimensions, up to 4096 pixels per side, 4 megapixels and 2 MiB per file. Use non-interlaced, 8-bit RGB or RGBA PNGs. The reader accepts standard Chromium output and rejects extra metadata chunks outside sRGB, gAMA, cHRM and pHYs. Do not use symlinks or hard links.

Write `manifest.json` last, using the actual capture ID and one frame per configured viewport. Only report interactions that passed. Exit nonzero on any failed assertion. The manifest must fit in 16 KiB, with 1–20 short descriptions of up to 240 characters per frame.

```json
{
  "capture": "<value of FOURLINE_VISUAL_CAPTURE>",
  "frames": [
    { "width": 390, "height": 844, "interactions": ["Tab focused Retry", "Enter displayed Saved"] },
    { "width": 1280, "height": 720, "interactions": ["Tab focused Retry", "Enter displayed Saved"] }
  ]
}
```

Fourline records the tree, round, final command and a digest of the screenshots and interaction results. It rejects missing or changed evidence at review, commit and draft creation. Each repair needs another approved capture. A pre-merge rerun must reproduce the reviewed evidence exactly. Prefer draft delivery for dynamic pages. These local checks detect stale artifacts and accidental changes. They rely on a trusted check script and do not authenticate the author or prove browser provenance.

## Validate the integration in a Fourline checkout

Run `npm ci` and `node --test spec/visual.test.mjs` for offline tests with simulated API responses. With Playwright and Chromium available, run `node --test spec/visual.live.mjs` for the optional local browser trial. It verifies both screen sizes, catches narrow-screen overflow and detects broken retry behavior without making model calls.
