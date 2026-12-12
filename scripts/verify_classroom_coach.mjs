// Disposable classroom with a local inference server. Checks classroom proposals against the running application.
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
const out = path.resolve(process.argv[3] || ".work/coach-flow");
await mkdir(out, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || undefined,
});
const username = "mentor-" + randomUUID().slice(0, 16);
const password = "Learn-" + randomUUID();
const report = { result: "FAIL", checks: [] };
let page;
const errors = [];
const authoring = process.argv.includes("--authoring");
const model = authoring || process.argv.includes("--model");
assert.ok(
  !model || !process.argv.includes("--verify-program"),
  "Do not submit model generated programs",
);
async function sign(register) {
  const p = await browser.newPage({
    viewport: { width: 1380, height: 905 },
    locale: "zh-CN",
    reducedMotion: "reduce",
  });
  p.setDefaultTimeout(40000);
  await p.goto(base);
  if (register)
    await p.getByRole("button", { name: "注册", exact: true }).click();
  await p.getByLabel("用户名").fill(username);
  await p.getByLabel("密码", { exact: true }).fill(password);
  await p
    .getByRole("button", {
      name: register ? "注册并进入" : "进入工作台",
      exact: true,
    })
    .click();
  if (register) {
    await p.getByLabel("工作空间名称", { exact: true }).fill("泛型与类型安全");
    await p.getByRole("button", { name: "创建工作空间", exact: true }).click();
  }
  await p.locator(".next-action h3").waitFor();
  return p;
}
try {
  const first = (page = await sign(true));
  await first
    .getByLabel("描述你的学习目标")
    .fill("PECS 中 extends 和 super 怎么选？再看类型擦除。");
  await first.locator(".topic-switch").filter({ hasText: "G12" }).waitFor();
  await first.getByRole("button", { name: "查看学习大纲" }).click();
  await first
    .getByRole("dialog", { name: "确认学习大纲" })
    .getByRole("button", { name: "进入课堂", exact: true })
    .click();
  await first.getByRole("region", { name: "我的课件播放器" }).waitFor();
  const p = first;
  p.setDefaultTimeout(model ? 250000 : 40000);
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("response", (response) => {
    if (response.status() >= 400 && response.url().includes("/api/"))
      errors.push(
        response.request().method() +
          " " +
          new URL(response.url()).pathname.replace(/[0-9a-f-]{36}/g, "*") +
          " " +
          response.status(),
      );
  });
  const helper = p.getByRole("complementary", { name: "课堂导师" });
  const click = (root, name) =>
    root.getByRole("button", { name, exact: true }).click();
  const shot = (name) =>
    p.screenshot({
      path: path.join(out, name + ".png"),
      animations: "disabled",
    });
  const wait = async (sel) => {
    await p.locator(sel).first().waitFor();
  };
  const receipts = new Map();
  p.on("response", async (r) => {
    if (
      !r.url().includes("/tutor/") ||
      r.status() !== 200 ||
      r.request().method() !== "GET"
    )
      return;
    const body = await r.json().catch(() => null);
    for (const t of body?.messages || (body ? [body] : [])) {
      if (!t.completedAt || receipts.has(t.id)) continue;
      const receipt = {
        status: t.status,
        mode: t.mode,
        usage: t.usage,
        cleanText:
          !/(citedChunkIds|\b[\da-f]{8}-[\da-f]{4}-|\{\s*"?(?:activity|before))/i.test(
            t.answer + " " + t.proposal?.value,
          ),
        intent: t.proposal?.intent,
        origin: t.proposal?.origin,
        error: t.errorCode,
        citations: t.evidenceRefs.length,
      };
      receipts.set(t.id, receipt);
      if (model) console.log(JSON.stringify(receipt));
      report.receipts = [...receipts.values()];
    }
  });
  const check = (name) => {
    report.checks.push(name);
    console.log(name);
  };
  if (authoring) {
    await click(p.locator(".classroom-scenes"), "代码实验");
    const editor = p.locator(".code-editor").first();
    await editor.waitFor();
    const coach = p.getByRole("group", { name: "课堂代码助手" });
    const source =
      "import java.util.List;\nclass Main {\n  static void use(List<? extends Number> list) { list.add(1); }\n}";
    await editor.fill(source);
    await click(coach, "代码助手");
    await coach.getByLabel("代码建议来源").selectOption("MODEL");
    const outcomes = [];
    for (const [task, goal] of [
      [
        "REVIEW_JAVA",
        "请解释为什么 list.add(1) 在上界通配符条件下不能编译，用 List<Double> 作为反例。",
      ],
      [
        "WRITE_JAVA",
        "用 import java.util.List; 和 class Main 写完整 Java 17 程序。在 public static void main(String[] args) 中，用 List<Integer> scores = List.of(5, 8); 然后用 System.out.println(scores.get(0)); 读取首项。",
      ],
    ]) {
      await click(coach, task === "REVIEW_JAVA" ? "审阅代码" : "写完整示例");
      await coach.getByLabel("代码要求").fill(goal);
      const [posted] = await Promise.all([
        p.waitForResponse(
          (r) =>
            r.url().endsWith("/api/v1/tutor/requests") &&
            r.request().method() === "POST",
        ),
        click(coach, "获取建议"),
      ]);
      assert.equal(posted.status(), 202);
      const input = posted.request().postDataJSON();
      assert.equal(input.focus.intent, task);
      assert.equal(!!input.focus.editor, task === "REVIEW_JAVA");
      const id = (await posted.json()).id;
      let reply;
      for (let i = 0; i < 150; i++) {
        await p.waitForTimeout(1800);
        reply = await (
          await p.request.get(base + "/api/v1/tutor/requests/" + id)
        ).json();
        if (reply.completedAt) break;
      }
      assert.ok(reply.completedAt);
      assert.equal(await editor.inputValue(), source);
      const val = reply.proposal?.value || "";
      const info = {
        task,
        status: reply.status,
        error: reply.errorCode,
        answer: reply.answer,
        proposal: val,
        usage: reply.usage,
        evidence: reply.evidenceRefs.length,
        originalIntact: true,
      };
      outcomes.push(info);
      report.outcomes = outcomes;
      console.log(info);
      if (reply.status !== "COMPLETED") continue;
      await coach.locator(".coach-result").scrollIntoViewIfNeeded();
      await shot(task.toLowerCase());
      if (
        task === "REVIEW_JAVA" &&
        reply.proposal.origin === "COURSE" &&
        val.startsWith("课程核对")
      ) {
        const review = coach.locator(".review-advice");
        await review.waitFor();
        const reason = review.locator(":scope > p");
        assert.match(await reason.innerText(), /未知/);
        const code = review.locator("pre code");
        assert.equal(await code.isVisible(), false);
        const expand = review.getByText("查看反例", { exact: true });
        await expand.click();
        await code.waitFor();
        assert.match(await code.innerText(), /List<Double>/);
        assert.equal(await editor.inputValue(), source);
        await shot("counterexample");
        await expand.click();
        assert.equal(await code.isVisible(), false);
        assert.equal(await editor.inputValue(), source);
        check(
          "Review conclusion first, expandable complete counterexample and unchanged editor",
        );
      }
      if (task === "WRITE_JAVA") {
        await click(coach, "替换全文");
        assert.equal(await editor.inputValue(), val);
        await click(coach, "撤销应用");
        assert.equal(await editor.inputValue(), source);
        info.undone = true;
      } else
        assert.equal(
          await coach.getByRole("button", { name: "替换全文" }).count(),
          0,
        );
    }
    assert.deepEqual(errors, []);
    assert.ok(
      outcomes.every(
        (t) => t.status === "COMPLETED" && t.evidence && t.usage.usedTokens > 0,
      ),
    );
    assert.match(outcomes[0].proposal, /List<Double>/);
    assert.match(outcomes[0].proposal, /编译不通过/);
    assert.match(outcomes[0].proposal, /未知/);
    assert.doesNotMatch(
      outcomes[0].proposal,
      /List<Double> 无法编译|需要接收 Number 类型/,
    );
    assert.match(outcomes[1].proposal, /import java\.util\.(List|\*);/);
    assert.match(outcomes[1].proposal, /List\.of\(5,\s*8\)/);
    assert.ok(outcomes[1].undone);
    assert.doesNotMatch(outcomes[1].answer, /class Main/);
    check(
      "review catches the rejected upper bound write and gives a counterexample",
    );
    check(
      "whole program includes List import, replaces the draft only after confirmation and supports undo",
    );
    assert.match(outcomes[1].proposal, /println\(scores\.get\(0\)\)/);
  } else {
    const box = helper.getByLabel("输入你的问题");
    await helper.locator(".coach-tabs").waitFor();
    const align = await p
      .locator(
        ".classroom-lesson,.classroom-scenes,.classroom-helper-head,.classroom-tool-tabs",
      )
      .evaluateAll((es) =>
        es.map((e) => {
          const { x, y, width, height } = e.getBoundingClientRect();
          return [x, y, width, height];
        }),
      );
    console.log("headers", align);
    report.headers = align;
    assert.equal(align.length, 4);
    assert.ok(
      Math.abs(align[0][1] - align[2][1]) <= 1 &&
        Math.abs(align[1][1] - align[3][1]) <= 1,
    );
    await shot("desk");
    await helper.getByLabel("提示深度").selectOption("3");
    await box.fill("先保留普通问题");
    await click(helper, "来源");
    await click(helper, "导师");
    assert.equal(await box.inputValue(), "先保留普通问题");
    assert.equal(await helper.getByLabel("提示深度").inputValue(), "3");
    check("tab context preserved");
    await click(helper, "学习偏好");
    await box.fill("用篮球阵容解释泛型，每次先让我预测。");
    await click(helper, "下一步");
    assert.equal(await box.inputValue(), "");
    await click(helper, "学习偏好");
    assert.match(await box.inputValue(), /篮球/);
    if (model) await helper.getByLabel("回答方式").selectOption("MODEL");
    await click(helper, "发送问题");
    await wait(".mentor-proposal textarea");
    const pref = helper.getByLabel("学习偏好草稿");
    assert.ok((await pref.inputValue()).length > 0);
    await pref.fill("先用篮球阵容做一次预测，再画出类型关系。");
    await click(helper, "确认保存偏好");
    await helper.getByText("已加入工作空间记忆").waitFor();
    await shot("profile");
    await click(helper, "撤回这条偏好");
    await helper
      .getByText(/已撤回。/)
      .first()
      .waitFor();
    assert.equal(await box.inputValue(), "先保留普通问题");
    check("preference preview, edit, save and revoke");
    await click(helper, "下一步");
    await click(helper, "发送问题");
    const next = helper.locator(".mentor-proposal").first();
    const forward = next.getByRole("button", { name: /^前往/ });
    await forward.waitFor();
    assert.match(await next.innerText(), /已判分 0 次/);
    await forward.scrollIntoViewIfNeeded();
    await shot(model ? "model-next" : "next");
    await forward.click();
    check("grounded next activity");
    await click(p.locator(".classroom-scenes"), "代码实验");
    const editor = p.locator(".code-editor").first();
    await editor.waitFor();
    const coach = p.getByRole("group", { name: "课堂代码助手" });
    const source =
      "import java.util.*;\nclass Main {\n  public static void main(String[] args) {\n    List<Integer> players = List.of(5, 8);\n    System.out.println(players." +
      (model ? "" : "g") +
      ");\n  }\n}";
    const cursor = source.indexOf(");\n  }");
    assert.ok(cursor > 0);
    const position = async () => {
      await editor.focus();
      await editor.evaluate((el, n) => el.setSelectionRange(n, n), cursor);
    };
    await editor.fill(source);
    await position();
    await click(coach, "代码助手");
    if (model) {
      await coach.getByLabel("代码建议来源").selectOption("MODEL");
      await coach
        .getByLabel("代码要求")
        .fill("用 get(0) 读取第一个球员编号，不要重复点号或分号。");
    }
    await click(coach, "获取建议");
    await wait(".coach-result pre");
    await coach.scrollIntoViewIfNeeded();
    await shot(model ? "model-code" : "code");
    const insertion = coach.locator("pre mark");
    const proposed = await insertion.textContent();
    // Inspect the final cascade, including the syntax spans inside the proposed insertion.
    report.completionContrast = {};
    for (const colorScheme of ["light", "dark"]) {
      await p.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      await p.waitForFunction(
        (mode) => document.documentElement.dataset.theme === mode,
        colorScheme,
      );
      const minContrast = await insertion.evaluate((tag) => {
        const luminance = (color) => {
          const rgb = /^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/.exec(color);
          if (!rgb) throw new Error("Expected an opaque color: " + color);
          const [r, g, b] = rgb.slice(1).map((byte) => {
            const v = Number(byte) / 255;
            return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
          });
          return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        };
        const background = luminance(getComputedStyle(tag).backgroundColor);
        return Math.min(
          ...[tag, ...tag.querySelectorAll("span")].map((token) => {
            const fg = luminance(getComputedStyle(token).color);
            return (
              (Math.max(fg, background) + 0.05) /
              (Math.min(fg, background) + 0.05)
            );
          }),
        );
      });
      assert.ok(
        minContrast >= 4.5,
        colorScheme + " completion contrast " + minContrast,
      );
      report.completionContrast[colorScheme] = Number(minContrast.toFixed(2));
    }
    await p.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
    check("Completion token contrast in both light and dark themes");
    if (!model) assert.equal(proposed, "et(0)");
    else report.codeSuggestion = proposed;
    await click(coach, "插入光标处");
    assert.equal(
      await editor.inputValue(),
      source.slice(0, cursor) + proposed + source.slice(cursor),
    );
    if (process.argv.includes("--verify-program")) {
      assert.equal(
        model,
        false,
        "Only submit the fixed deterministic course test here",
      );
      const panel = p.getByRole("region", { name: "代码工作台" });
      assert.equal(
        await editor.inputValue(),
        source.replace("players.g);", "players.get(0));"),
      );
      const [submitted] = await Promise.all([
        p.waitForResponse(
          (r) =>
            r.url().endsWith("/api/v1/compile-jobs") &&
            r.request().method() === "POST",
        ),
        click(panel, "运行代码"),
      ]);
      assert.equal(submitted.status(), 202);
      const job = await submitted.json();
      await panel
        .locator("pre.compiler-output")
        .filter({ hasText: "5" })
        .waitFor();
      const completed = await (
        await p.request.get(base + "/api/v1/compile-jobs/" + job.id)
      ).json();
      assert.equal(completed.status, "SUCCEEDED");
      assert.equal(completed.output, "5\n");
      assert.equal(completed.attemptId, null);
      report.isolatedRun = {
        mode: completed.mode,
        language: completed.language,
        output: completed.output,
        phase: completed.status,
      };
      check("explicitly submitted completed code to isolated runner");
    }
    await click(coach, "撤销应用");
    assert.equal(await editor.inputValue(), source);
    check("completion inserted at cursor and undone");
    if (!model) {
      await position();
      await click(coach, "获取建议");
      await editor.fill(source + "\n// hands off");
      await coach.getByText(/原稿已变化/).waitFor();
      assert.equal(
        await coach.getByRole("button", { name: "插入光标处" }).count(),
        0,
      );
      check("stale code cannot apply");
      await click(coach, "审阅代码");
      await click(coach, "获取建议");
      await coach
        .locator(".review-text .mentor-answer > p")
        .filter({ hasText: /核对赋值两端/ })
        .first()
        .waitFor();
      await click(coach, "写完整示例");
      await click(coach, "获取建议");
      await click(coach, "替换全文");
      assert.match(await editor.inputValue(), /class Demo/);
      await click(coach, "撤销应用");
      assert.match(await editor.inputValue(), /hands off/);
      check("review and whole file preview, replace, undo");
    }
    await p.setViewportSize({ width: 390, height: 844 });
    await click(p.locator(".classroom-phone-tabs"), "导师");
    await click(helper, "学习偏好");
    await box.fill("手机偏好");
    await click(p.locator(".classroom-phone-tabs"), "笔记");
    await click(p.locator(".classroom-phone-tabs"), "导师");
    assert.equal(await box.inputValue(), "手机偏好");
    await p.evaluate(() => window.scrollTo(0, 0));
    await shot("phone");
    for (const width of [320, 390, 768, 1024, 1380]) {
      await p.setViewportSize({ width, height: 844 });
      await p.evaluate(
        () =>
          new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve)),
          ),
      );
      const size = await p.evaluate(() => [
        document.documentElement.scrollWidth,
        window.innerWidth,
      ]);
      assert.ok(size[0] <= size[1] + 1, "overflow " + size);
    }
    check("phone draft preserved and five viewport widths");
    if (model) {
      assert.equal(receipts.size, 3);
      for (const t of receipts.values())
        assert.ok(
          t.mode === "MODEL" &&
            t.cleanText &&
            t.origin.startsWith("MODEL_") &&
            t.citations &&
            t.usage.usedTokens > 0,
        );
      assert.equal(report.codeSuggestion.trim(), "get(0)");
    }
    assert.deepEqual(errors, []);
  }
  report.result = "PASS";
} finally {
  if (page && report.result !== "PASS") {
    await page.screenshot({ path: path.join(out, "failure.png") });
    console.log((await page.locator("body").innerText()).slice(-950));
  }
  await browser.close();
  await writeFile(
    path.join(out, "coach-flow.json"),
    JSON.stringify({ ...report, errors, model }, null, 2) + "\n",
  );
  console.log(report, errors);
}
