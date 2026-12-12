// Run only against a disposable learner database. Creates a learner and a workspace via the UI.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
const { chromium } = createRequire(
  new URL("../frontend/package.json", import.meta.url),
)("playwright");
const base = process.argv[2];
assert.match(base, /^http:\/\/127\.0\.0\.1:\d{1,5}$/);
const out = path.resolve(process.argv[3] || ".work/studio-review");
await mkdir(out, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || undefined,
});
const context = await browser.newContext({
  viewport: { width: 1440, height: 940 },
  locale: "zh-CN",
});
await context.grantPermissions(["clipboard-read", "clipboard-write"], {
  origin: base,
});
const p = await context.newPage();
p.setDefaultTimeout(18000);
const errors = [];
const report = { result: "FAIL", checks: [], errors };
const check = (name) => {
  console.log(name);
  report.checks.push(name);
};
p.on("pageerror", (error) => errors.push(error.message));
const button = (name, root = p) =>
  root.getByRole("button", { name, exact: true });
const click = (name, root) => button(name, root).click();
const shot = async (name, root = p) => {
  await p.evaluate(() => document.fonts.ready);
  await root.screenshot({
    path: path.join(out, name + ".png"),
    animations: "disabled",
  });
};
async function viewport(width, height = 844) {
  await p.setViewportSize({ width, height });
  await p.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      ),
  );
  await p.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a instanceof CSSTransition && a.playState === "running")
        .map((a) => a.finished.catch(() => {})),
    ),
  );
  const dimensions = await p.evaluate(() => [
    document.documentElement.scrollWidth,
    innerWidth,
  ]);
  assert.ok(
    dimensions[0] <= dimensions[1] + 1,
    "Page overflow " + dimensions.join("/"),
  );
}
async function sizes() {
  for (const width of [320, 360, 390, 600, 768, 1024, 1280, 1440])
    await viewport(width);
  await viewport(1440, 940);
}
async function aligned(rail) {
  const delta = await rail.evaluate((node) => {
    const el = node.querySelector(
      "button[aria-pressed=true],button[aria-current=page]",
    );
    const style = getComputedStyle(node, "::before");
    const transform = new DOMMatrix(style.transform);
    return [
      Math.abs(transform.m41 - el.offsetLeft),
      Math.abs(parseFloat(style.width) - el.offsetWidth),
    ];
  });
  assert.ok(
    delta.every((x) => x <= 1),
    "Misaligned selection " + delta,
  );
}
try {
  await p.goto(base);
  await p.getByLabel("用户名").waitFor();
  await shot("login");
  await click("注册");
  await p.getByLabel("用户名").fill("studio-" + randomUUID().slice(0, 10));
  await p.getByLabel("密码", { exact: true }).fill("Learn-" + randomUUID());
  await click("注册并进入");
  await p.getByLabel("工作空间名称", { exact: true }).fill("Java 泛型学习");
  await click("创建工作空间");
  await p.locator(".next-action h3").waitFor();
  await p.locator(".row-index .course-open").first().waitFor();
  assert.equal(await p.locator(".course-open").count(), 16);
  // Measure the transition itself as well as the settled state.
  await viewport(1440, 940);
  await p.setViewportSize({ width: 320, height: 844 });
  const frames = await p.evaluate(async () => {
    const widths = [];
    for (let i = 0; i < 25; i++) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      widths.push(document.documentElement.scrollWidth);
    }
    return widths;
  });
  report.maxDuringResize = Math.max(...frames);
  assert.ok(report.maxDuringResize <= 321, "Transient page overflow " + frames);
  check("Desktop to 320px with 25 consecutive frame measurements");
  await sizes();
  await p.mouse.move(0, 0);
  await shot("home");
  const filters = p.getByRole("group", { name: "章节筛选" });
  await button("全部章节", filters).focus();
  await p.keyboard.press("ArrowRight");
  assert.ok(
    await button("基础与建模", filters).evaluate(
      (e) => e === document.activeElement,
    ),
  );
  assert.equal(await p.locator(".course-open").count(), 16);
  await p.keyboard.press("Enter");
  await p.waitForFunction(
    () => document.querySelectorAll(".course-open").length === 6,
  );
  await filters.evaluate((e) =>
    Promise.all(
      e.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => {})),
    ),
  );
  await aligned(filters);
  await p.keyboard.press("Home");
  await p.keyboard.press("Enter");
  const find = p.getByLabel("搜索课程章节");
  await find.fill("PECS");
  assert.equal(await p.locator(".course-open").count(), 1);
  await find.fill("");
  await click("切换到卡片");
  await sizes();
  await shot("gallery");
  await p.reload();
  await p.locator(".tile-index .course-open").first().waitFor();
  await click("切换到列表");
  await p.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await p.waitForFunction(
    () => document.documentElement.dataset.theme === "dark",
  );
  await shot("dark");
  assert.ok(
    await filters.evaluate(
      (e) =>
        parseFloat(getComputedStyle(e, "::before").transitionDuration) < 0.01,
    ),
  );
  await viewport(390);
  await shot("mobile-home");
  await p.emulateMedia({
    colorScheme: "light",
    reducedMotion: "no-preference",
  });
  await viewport(1440, 940);
  check(
    "Home and gallery, search, keyboard focus vs activation, theme, saved view and reduced motion",
  );
  const goal = p.getByLabel("描述你的学习目标");
  await goal.fill("PECS 中 extends 和 super 怎么选？再看类型擦除。");
  await p.locator(".topic-switch").filter({ hasText: "G12" }).waitFor();
  await goal.press("Control+Enter");
  await click("进入课堂", p.getByRole("dialog", { name: "确认学习大纲" }));
  const player = p.getByRole("region", { name: "我的课件播放器" });
  await player.locator(".maic-ruler").waitFor();
  const helper = p.getByRole("complementary", { name: "课堂导师" });
  await helper.locator(".coach-tabs").waitFor();
  await p.evaluate(() => window.scrollTo(0, 0));
  await shot("classroom");
  await click("专注阅读", player);
  await player.locator(".maic-reading-copy").waitFor();
  await click("下一页课件", player);
  assert.equal(await player.getByLabel("选择课件场景").inputValue(), "1");
  assert.equal(
    await player.locator(".maic-ruler span[aria-current]").count(),
    1,
  );
  await click("上一页课件", player);
  await sizes();
  await shot("reading");
  check(
    "Goal keyboard submission, lesson outline, reading, page controls and responsive layout",
  );
  const box = helper.getByLabel("输入你的问题");
  await helper.getByLabel("提示深度").selectOption("3");
  await box.fill(
    "为什么不能向 List<? extends Number> 写入 Integer？Integer 不也是 Number 的子类吗？",
  );
  await click("发送问题", helper);
  const answer = helper.locator(".mentor-answer").first();
  const sample = answer.locator("pre code").first();
  await sample.waitFor();
  assert.ok((await sample.locator("[class^=syn-]").count()) > 0);
  const block = answer.locator(".source-block").first();
  const source = await sample.textContent();
  assert.ok(source.includes("List<"));
  await click("复制代码", block);
  await block.getByText("已复制", { exact: true }).waitFor();
  assert.equal(await p.evaluate(() => navigator.clipboard.readText()), source);
  await click("自动换行", block);
  assert.equal(await block.getAttribute("data-wrap"), "false");
  await click("自动换行", block);
  await sample.evaluate((e) => e.scrollIntoView({ block: "center" }));
  await shot("answer");
  await viewport(390);
  await click("导师", p.locator(".classroom-phone-tabs"));
  await sample.evaluate((e) => e.scrollIntoView({ block: "center" }));
  await shot("mobile-answer");
  await box.fill("保留已有草稿");
  await click("追问这段代码", answer);
  assert.ok((await box.inputValue()).startsWith("保留已有草稿"));
  assert.ok((await box.inputValue()).includes(source));
  assert.equal(await helper.locator(".conversation-turn").count(), 1);
  await box.fill("");
  check(
    "Real PECS reply, exact clipboard, source wrapping, follow-up without submitting or losing draft",
  );
  await viewport(1440, 940);
  await click("代码实验", p.locator(".classroom-scenes"));
  const editor = p.locator(".code-editor").first();
  await editor.waitFor();
  const initial = await editor.inputValue();
  assert.ok(initial.length > 0);
  await editor.focus();
  await editor.evaluate((e) => e.scrollIntoView({ block: "center" }));
  await shot("lab");
  await editor.press("Control+Home");
  await editor.press("ArrowDown");
  assert.equal(
    await editor.evaluate((e) => e.selectionStart),
    initial.indexOf("\n") + 1,
  );
  assert.equal(
    await editor.evaluate((e) =>
      e.closest(".editor-frame").style.getPropertyValue("--caret-row").trim(),
    ),
    "1",
  );
  const stress = Array.from(
    { length: 90 },
    (_, i) => "    // 泛型 " + i + " " + "ABC".repeat(70),
  ).join("\n");
  await editor.fill(stress);
  await editor.evaluate((e) => {
    e.scrollLeft = 420;
    e.scrollTop = 712;
  });
  await p.waitForFunction(() => {
    const e = document.querySelector(".code-editor"),
      m = document.querySelector(".editor-mirror");
    return (
      e.scrollTop > 0 &&
      e.scrollLeft > 0 &&
      e.scrollTop === m.scrollTop &&
      e.scrollLeft === m.scrollLeft
    );
  });
  const frame = p.locator(".editor-frame").first();
  assert.equal(await frame.locator(".editor-mirror").textContent(), stress);
  const fonts = await frame.evaluate((f) =>
    [f.querySelector("textarea"), f.querySelector(".editor-mirror")].map(
      (e) => {
        const cs = getComputedStyle(e);
        return [
          cs.fontSize,
          cs.fontFamily,
          cs.fontWeight,
          cs.letterSpacing,
          cs.lineHeight,
          cs.tabSize,
          cs.padding,
          cs.whiteSpace,
        ];
      },
    ),
  );
  assert.deepEqual(fonts[0], fonts[1]);
  await editor.dispatchEvent("compositionstart");
  assert.equal(await frame.getAttribute("data-plain"), "true");
  assert.ok(
    await editor.evaluate(
      (e) => getComputedStyle(e).webkitTextFillColor !== "rgba(0, 0, 0, 0)",
    ),
  );
  await editor.dispatchEvent("compositionend");
  assert.equal(await frame.getAttribute("data-plain"), "false");
  await p.emulateMedia({ forcedColors: "active" });
  assert.ok(
    await editor.evaluate(
      (e) => getComputedStyle(e).webkitTextFillColor !== "rgba(0, 0, 0, 0)",
    ),
  );
  await p.emulateMedia({ forcedColors: "none" });
  await editor.fill(initial);
  await sizes();
  await editor.focus();
  await p.keyboard.press("Tab");
  assert.ok(await editor.evaluate((e) => e !== document.activeElement));
  check(
    "Editor font metrics, both scroll axes, composition events, forced colours and Tab exit",
  );
  if (process.argv.includes("--verify-program")) {
    // Fixed regression fixture only. Never submit the user's draft or a generated answer.
    const panel = p.getByRole("region", { name: "代码工作台" });
    await panel.getByLabel("语言和任务").selectOption("RUN_JAVA");
    const bad =
      'class Main {\n  public static void main(String[] args) {\n    int count = "abc";\n  }\n}';
    await editor.fill(bad);
    await click("运行代码", panel);
    const diagnostic = panel
      .getByRole("button", { name: /定位第 3 行/ })
      .first();
    await diagnostic.click();
    assert.equal(
      await editor.evaluate((e) =>
        e.value.slice(e.selectionStart, e.selectionEnd),
      ),
      bad.split("\n")[2],
    );
    await p.waitForFunction(() => {
      const active = document.activeElement;
      return (
        active?.matches("textarea.code-editor") &&
        active
          .closest(".editor-frame")
          .style.getPropertyValue("--caret-row")
          .trim() === "2"
      );
    });
    await shot("diagnostic");
    await editor.fill(bad.replace('"abc"', "3"));
    await diagnostic.waitFor({ state: "detached" });
    await panel.getByText(/下面是上次提交的结果/).waitFor();
    check(
      "Fixed Java diagnostic selects the failing line and cannot target a modified draft",
    );
  }
  assert.deepEqual(errors, []);
  report.result = "PASS";
} finally {
  if (report.result !== "PASS") await shot("failure").catch(() => {});
  await browser.close();
  await writeFile(
    path.join(out, "studio-review.json"),
    JSON.stringify(report, null, 2) + "\n",
  );
}
