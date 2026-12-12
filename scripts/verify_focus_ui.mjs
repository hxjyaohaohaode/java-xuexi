// Use a disposable loopback demo. No real account, model request or program execution.
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
const { chromium } = createRequire(
  new URL("../frontend/package.json", import.meta.url),
)("playwright");
const base = process.argv[2];
assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/);
const out = path.resolve(process.argv[3] || ".work/focus-ui");
await mkdir(out, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || undefined,
});
const p = await browser.newPage({
  locale: "zh-CN",
  viewport: { width: 1440, height: 940 },
});
p.setDefaultTimeout(25000);
const report = {
  result: "FAIL",
  browser: browser.version(),
  checks: [],
  viewports: [],
  requests: [],
  errors: [],
};
const check = (msg) => {
  report.checks.push(msg);
  console.log(msg);
};
p.on("pageerror", (err) => report.errors.push(err.message));
p.on("request", (r) => {
  if (r.method() !== "POST") return;
  if (r.url().endsWith("/tutor/requests")) {
    const body = r.postDataJSON();
    report.requests.push({
      intent: body.focus?.intent,
      mode: body.mode,
      hasEditor: !!body.focus?.editor,
    });
  }
  if (r.url().endsWith("/compile-jobs"))
    report.errors.push("Unexpected submission");
});
const button = (name, root = p) =>
  root.getByRole("button", { name, exact: typeof name === "string" });
const click = async (name, root) => button(name, root).click();
const shot = async (name) =>
  p.screenshot({ path: path.join(out, name + ".png"), animations: "disabled" });
const size = async (width, height) => {
  await p.setViewportSize({ width, height });
  await p.evaluate(async () => {
    await document.fonts.ready;
    await new Promise((end) =>
      requestAnimationFrame(() => requestAnimationFrame(end)),
    );
  });
  assert.ok(
    await p.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
    "Page overflow " + width,
  );
};
const visible = async (loc, margin = 0) => {
  await loc.waitFor();
  return loc.evaluate((e, m) => {
    const r = e.getBoundingClientRect();
    const hit = document.elementFromPoint(
      r.x + r.width / 2,
      r.y + r.height / 2,
    );
    return (
      r.top >= 0 &&
      r.bottom <= innerHeight - m + 1 &&
      r.left >= -1 &&
      r.right <= innerWidth + 1 &&
      !!hit &&
      e.contains(hit)
    );
  }, margin);
};
const waitForFocus = async (loc) => {
  await loc.evaluate(
    (e) =>
      new Promise((resolve, reject) => {
        let count = 0;
        function tick() {
          if (document.activeElement === e) resolve();
          else if (++count > 50)
            reject(Error("Focus did not reach " + e.tagName));
          else requestAnimationFrame(tick);
        }
        tick();
      }),
  );
};
try {
  await p.goto(base);
  await click("注册");
  await p.getByLabel("用户名").fill("focus-" + randomUUID().slice(0, 10));
  await p.getByLabel("密码", { exact: true }).fill("Learn-" + randomUUID());
  await click("注册并进入");
  await p.getByLabel("工作空间名称", { exact: true }).fill("Java 泛型学习");
  await click("创建工作空间");
  const first = p.locator(".course-open").first();
  await first.waitFor();
  const profile = p.locator(".profile-menu");
  assert.ok(!(await p.locator("#workspace-select").isVisible()));
  await profile.locator("summary").click();
  await p.locator("#workspace-select").waitFor();
  await p.keyboard.press("Escape");
  assert.ok(!(await p.locator("#workspace-select").isVisible()));
  await waitForFocus(profile.locator("summary"));
  await p.locator(".nav-advanced summary").click();
  await p.locator(".nav-palette").waitFor();
  await shot("palette");
  await p.locator(".study-title").click();
  assert.ok(!(await p.locator(".nav-palette").isVisible()));
  await p.locator(".goal-inspiration summary").click();
  await click("先预测再验证");
  const goal = p.getByLabel("描述你的学习目标");
  assert.match(await goal.inputValue(), /预测/);
  await goal.fill("");
  check("Profile switcher, tools and prompt menu close and return focus");
  await p.locator('.sidebar a[href="#practice"]').click();
  await p.locator(".question-card").waitFor();
  await size(390, 844);
  const picker = p.getByLabel("切换题目");
  const question = p.locator(".question-prompt").first();
  const old = await question.innerText();
  await picker.selectOption({ index: 1 });
  await p.waitForFunction(
    (t) => document.querySelector(".question-prompt")?.innerText !== t,
    old,
  );
  await picker.selectOption({ index: 0 });
  await p.waitForFunction(
    (t) => document.querySelector(".question-prompt")?.innerText === t,
    old,
  );
  assert.ok(await visible(question, 64));
  assert.ok(await visible(button("提交作答"), 64));
  await shot("practice-phone");
  check(
    "Question and submit button fit the mobile viewport after switching twice",
  );
  await size(1440, 940);
  await p.locator('.sidebar nav a[href="#home"]').click();
  await goal.fill("对照 PECS 中的 extends 和 super");
  await p.locator(".topic-switch").filter({ hasText: "G12" }).waitFor();
  await goal.press("Control+Enter");
  await click("进入课堂", p.getByRole("dialog", { name: "确认学习大纲" }));
  const sheet = p.locator(".maic-sheet").first();
  const helper = p.locator(".classroom-helper");
  const composer = helper.getByLabel("输入你的问题");
  const bottom = p.locator(".classroom-phone-tabs");
  await sheet.waitFor();
  await composer.waitFor();
  for (const [width, height] of [
    [1440, 940],
    [1366, 768],
    [1100, 768],
    [1024, 768],
    [768, 880],
    [390, 844],
    [360, 740],
    [320, 640],
  ]) {
    await size(width, height);
    const box = await sheet.boundingBox();
    assert.ok(
      box && box.y >= 0 && box.y < 210,
      "Courseware should start above 210px at " +
        width +
        " (actual " +
        box?.y +
        ")",
    );
    assert.equal(await p.locator("#classroom-route:visible").count(), 0);
    assert.equal(await p.locator(".maic-page-list:visible").count(), 0);
    if (width <= 760) await click("导师", bottom);
    else if (width <= 1040) await click("课堂导师");
    await composer.waitFor();
    const input = await composer.boundingBox();
    assert.ok(
      await visible(composer, width <= 760 ? 50 : 0),
      "Composer covered at " + width + " (" + JSON.stringify(input) + ")",
    );
    report.viewports.push({
      width,
      height,
      sheetTop: Math.round(box.y),
      inputBottom: Math.round(input.y + input.height),
    });
    await composer.fill("第 " + width + " 次草稿");
    await click("下一步", helper);
    assert.equal(await composer.inputValue(), "");
    await click("问本节", helper);
    assert.equal(await composer.inputValue(), "第 " + width + " 次草稿");
    if (width <= 760) await click("课堂", bottom);
    else if (width <= 1040) await click("收起导师");
    await sheet.waitFor();
  }
  check(
    "Courseware placement, unobstructed composer and drafts across eight sizes",
  );
  await size(1440, 940);
  if (!(await helper.isVisible())) await click("课堂导师");
  await click("课程目录");
  await p.locator(".classroom-index").waitFor();
  await p.keyboard.press("Escape");
  await waitForFocus(button("课程目录"));
  await click("查看完整学习路径");
  await shot("route");
  await p.keyboard.press("Escape");
  await waitForFocus(button("查看完整学习路径"));
  await click("代码实验", p.locator(".classroom-scenes"));
  const e = p.locator(".code-editor").first();
  const coach = p.locator(".code-coach");
  const original =
    "import java.util.*;\nclass Main {\n  public static void main(String[] args) {\n    List<Integer> ids=List.of(5,8);\n    System.out.println(ids.g);\n  }\n}";
  const cursor = original.indexOf("g);") + 1;
  await e.fill(original);
  await click("编辑快捷键", coach);
  await p.locator(".ide-keys").waitFor();
  await shot("keys");
  await p.keyboard.press("Escape");
  assert.equal(await p.locator(".ide-keys").count(), 0);
  const area = p.locator(".ide-surface");
  const proposal = coach.locator(".coach-result");
  const request = button("获取建议", coach);
  async function task(keys, label, kind) {
    await e.focus();
    await e.evaluate((v, n) => v.setSelectionRange(n, n), cursor);
    const count = report.requests.length;
    await e.press(keys);
    await waitForFocus(request);
    assert.equal(
      await button(label, coach).getAttribute("aria-pressed"),
      "true",
    );
    assert.equal(
      report.requests.length,
      count,
      "Task selection sent an implicit request",
    );
    await request.press("Enter");
    await coach.locator('[data-kind="' + kind + '"]').waitFor();
    assert.equal(report.requests.length, count + 1);
    assert.equal(await e.inputValue(), original);
    await proposal.evaluate((node) =>
      Promise.all(node.getAnimations().map((animation) => animation.finished)),
    );
    const frame = await area.boundingBox(),
      popup = await proposal.boundingBox();
    assert.ok(
      popup.x >= frame.x - 1 &&
        popup.y >= frame.y - 1 &&
        popup.x + popup.width <= frame.x + frame.width + 1 &&
        popup.y + popup.height <= frame.y + frame.height + 1,
      JSON.stringify({ kind, frame, popup }),
    );
  }
  await task("Alt+/", "光标补全", "COMPLETE_JAVA");
  await shot("complete");
  await e.press("Alt+Enter");
  await p.waitForFunction(() =>
    document.querySelector(".code-editor").value.includes("ids.get(0)"),
  );
  await click("撤销应用", coach);
  assert.equal(await e.inputValue(), original);
  await task("Alt+Shift+R", "审阅代码", "REVIEW_JAVA");
  assert.ok((await proposal.boundingBox()).width < 410);
  await shot("review");
  await p.keyboard.press("Escape");
  await waitForFocus(e);
  assert.ok(!(await proposal.isVisible()));
  await task("Alt+Shift+N", "写完整示例", "WRITE_JAVA");
  assert.ok(await e.isDisabled());
  assert.equal(await proposal.locator("pre").count(), 1);
  await shot("write");
  await button("替换全文", coach).press("Alt+Enter");
  await p.waitForFunction(() =>
    document.querySelector(".code-editor").value.includes("class Demo"),
  );
  await click("撤销应用", coach);
  assert.equal(await e.inputValue(), original);
  assert.deepEqual(
    report.requests.map((r) => r.hasEditor),
    [true, true, false],
  );
  assert.ok(report.requests.every((r) => r.mode === "EVIDENCE_ONLY"));
  assert.deepEqual(report.errors, []);
  check(
    "Shortcuts select without sending. Completion and full file apply and undo. Review closes with Escape.",
  );
  report.result = "PASS";
} finally {
  if (report.result !== "PASS") await shot("failure").catch(() => {});
  await browser.close();
  await writeFile(
    path.join(out, "focus.json"),
    JSON.stringify(report, null, 2) + "\n",
  );
}
