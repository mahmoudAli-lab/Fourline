"""Exercise the actual standalone HTML using Chrome on the Ubuntu CI runner."""
from pathlib import Path
import shutil
import subprocess
import tempfile

from fourline import dashboard

# Inject test assertions only into a disposable copy of the fictional snapshot.
ASSERTIONS = """
<script>
window.addEventListener("load",()=>{
 const one=selector=>document.querySelector(selector);
 const count=selector=>document.querySelectorAll(selector).length;
 function check(value,reason){if(!value)throw new Error(reason)}
 function fit(){check(document.documentElement.scrollWidth<=innerWidth,"horizontal overflow")}
 check(one(".brand img").naturalWidth>0,"logo");
 check(count(".job")===6 && count(".step")===6,"jobs and pipeline");
 check(one(".terminal code").textContent.includes("order-retries"),"initial action");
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
 one('[data-filter=bad]').click();
 check(count(".job")===1 && one(".stopped"),"blocked");
 const input=one("#search");
 input.value="missing";input.dispatchEvent(new Event("input"));
 check(!count(".job"),"empty result");
 one(".reset").click();
 check(count(".job")===6,"reset");
 input.value="#146";input.dispatchEvent(new Event("input"));
 check(count(".job")===1,"issue search");
 fit();
 document.documentElement.dataset.test="passed";
});
</script>
"""


def run():
    chrome = shutil.which("google-chrome") or shutil.which("chromium")
    if not chrome:
        raise RuntimeError("The dashboard browser test needs Chrome or Chromium.")
    with tempfile.TemporaryDirectory() as tmp:
        path = dashboard.sample(output=Path(tmp) / "sample.html")
        html = path.read_text(encoding="utf-8").replace("</body>", ASSERTIONS + "</body>")
        path.write_text(html, encoding="utf-8")
        for width in (1366, 768, 390):
            args = [chrome, "--headless", "--disable-gpu", "--no-first-run",
                    "--enable-logging=stderr", "--user-data-dir=" + str(Path(tmp) / str(width)),
                    f"--window-size={width},950", "--dump-dom", path.as_uri()]
            result = subprocess.run(args, timeout=40, capture_output=True, encoding="utf-8", errors="replace")
            if result.returncode or 'data-test="passed"' not in result.stdout[:500]:
                raise RuntimeError(f"Browser check failed at {width}px.\n{result.stderr[-3000:]}")
            print(f"Dashboard interactions passed for requested width {width}px")


if __name__ == "__main__":
    run()
