import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { board } from "../dist/dashboard.js";
import { which } from "../dist/core.js";

const assertions = `
<script>
window.addEventListener("load",()=>{
 const one=selector=>document.querySelector(selector);
 const count=selector=>document.querySelectorAll(selector).length;
 function check(value,reason){if(!value)throw new Error(reason)}
 function fit(){check(document.documentElement.scrollWidth<=innerWidth,"horizontal overflow")}
 check(one(".brand img").naturalWidth>0,"logo");
 check(count(".job")===6 && count(".step")===6,"jobs and pipeline");
 check(one(".terminal code").textContent.includes("order-retries"),"initial action");
 check(one(".meter").textContent.includes("Known tokens") && count(".meter progress")===2,"usage");
 check(one(".pills").textContent.includes("Docker"),"execution mode");
 fit();
 for(const [name,expected] of [["Brief","RetryTests.cs"],["Activity","Claude Code"],
                                ["Files","Checkout.cs"],["Overview","Attempt 2"]]){
  Array.from(document.querySelectorAll(".tabs button")).find(b=>b.textContent===name).click();
  check(one("#pane").textContent.includes(expected),name);
  fit();
 }
 one("#theme").click();
 check(document.documentElement.dataset.theme==="dark","theme");
 one('[data-filter=wait]').click();
 check(count(".job")===2,"waiting");
 one(".job:last-child").click();
 check(one("h2").textContent.includes("invoices"),"selection");
 const input=one("#search");
 const invoiceSelected=()=>one('.job[aria-pressed=true] .mono')?.textContent==="#146";
 function pressEscape(){
  document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}));
 }
 input.value="invoices";input.dispatchEvent(new Event("input"));
 one("#theme").focus();pressEscape();
 check(input.value==="invoices" && count(".job")===1 && invoiceSelected(),"Escape outside search");
 input.focus();pressEscape();
 check(input.value==="" && document.activeElement===input,"Escape clears search and keeps focus");
 check(count(".job")===2 && one('[data-filter=wait]').getAttribute("aria-pressed")==="true","Escape keeps the status filter");
 check(invoiceSelected(),"Escape keeps the selected job");
 pressEscape();
 check(invoiceSelected() && document.activeElement===input,"Escape with an empty search");
 one('[data-filter=bad]').click();
 check(count(".job")===1 && one(".stopped"),"blocked");
 input.value="missing";input.dispatchEvent(new Event("input"));
 check(!count(".job"),"empty result");
 one(".reset").click();
 check(count(".job")===6,"reset");
 input.value="cHeCkOuT.cs";input.dispatchEvent(new Event("input"));
 check(count(".job")===1 && one(".job .mono").textContent==="#148","changed file search");
 input.value="tests/orders/";input.dispatchEvent(new Event("input"));
 check(count(".job")===1 && one(".job .mono").textContent==="#148","changed directory search");
 input.value="simultaneous requests";input.dispatchEvent(new Event("input"));
 check(!count(".job"),"do not search private notes");
 input.value="";input.dispatchEvent(new Event("input"));
 check(count(".job")===6,"clear search");
 input.value="#146";input.dispatchEvent(new Event("input"));
 check(count(".job")===1 && one(".job .mono").textContent==="#146","issue without changed paths");
 fit();
 document.documentElement.dataset.test="passed";
});
</script>
`;
const chrome =
  process.env.CHROME_BIN || which("google-chrome", process.cwd()) || which("chromium", process.cwd());
if (!chrome) throw Error("Set CHROME_BIN to a Chrome or Chromium executable.");
const folder = mkdtempSync(join(tmpdir(), "fourline-browser-"));
try {
  const file = join(folder, "sample.html");
  const url = board(undefined, file);
  writeFileSync(file, readFileSync(file, "utf8").replace("</body>", assertions + "</body>"));
  for (const width of [1366, 768, 390]) {
    const result = spawnSync(
      chrome,
      [
        "--headless",
        "--disable-gpu",
        "--no-first-run",
        "--user-data-dir=" + join(folder, String(width)),
        "--window-size=" + width + ",950",
        "--dump-dom",
        url,
      ],
      { encoding: "utf8", timeout: 45000, maxBuffer: 4 * 1024 * 1024 },
    );
    if (result.error) throw result.error;
    if (result.status !== 0 || !result.stdout.slice(0, 500).includes('data-test="passed"'))
      throw Error("Browser check failed at " + width + "px. " + result.stderr.slice(-2500));
    console.log("Dashboard interactions passed for requested width " + width + "px");
  }
} finally {
  rmSync(folder, { recursive: true, force: true, maxRetries: 3 });
}
