// Run against a disposable demo only. Creates a synthetic learner, courseware and graded attempts.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
const { chromium } = createRequire(
  new URL("../frontend/package.json", import.meta.url),
)("playwright");
const url = process.argv[2];
assert.match(url, /^http:\/\/127\.0\.0\.1:\d{1,5}$/);
const folder = fileURLToPath(
  new URL("../.work/learning-route/", import.meta.url),
);
await mkdir(folder, { recursive: true });
const outcome = { result: "FAIL", checks: [], errors: [], viewports: [] };
const browser = await chromium.launch();
outcome.browser = browser.version();
const login = "study_" + randomUUID().replaceAll("-", "").slice(0, 14),
  password = "Study-" + randomUUID();
const btn = (p, name) => p.getByRole("button", { name, exact: true });
const check = (name) => {
  outcome.checks.push(name);
  console.log(name);
};
const shot = async (p, name) => {
  await p.screenshot({
    path: path.join(folder, name + ".png"),
    animations: "disabled",
  });
};
async function page() {
  const p = await browser.newPage({
    locale: "zh-CN",
    viewport: { width: 1366, height: 900 },
    reducedMotion: "reduce",
  });
  p.setDefaultTimeout(18000);
  p.on("pageerror", (e) => outcome.errors.push(e.message.slice(0, 110)));
  await p.goto(url);
  if (outcome.browserOnline === undefined)
    outcome.browserOnline = await p.evaluate(() => navigator.onLine);
  return p;
}
async function size(p, width, height, scene) {
  await p.setViewportSize({ width, height });
  await p.evaluate(
    () =>
      new Promise((done) =>
        requestAnimationFrame(() => requestAnimationFrame(done)),
      ),
  );
  const extra = await p.evaluate(
    () => document.documentElement.scrollWidth - innerWidth,
  );
  assert.ok(extra <= 1, scene + " exceeded width by " + extra);
  outcome.viewports.push({ scene, width, height, extra });
}
async function sign(p, register) {
  if (register) await btn(p, "注册").click();
  await p.getByLabel("用户名").fill(login);
  await p.getByLabel("密码", { exact: true }).fill(password);
  await btn(p, register ? "注册并进入" : "进入工作台").click();
  if (register) {
    await p.getByLabel("工作空间名称", { exact: true }).fill("泛型与类型安全");
    await btn(p, "创建工作空间").click();
  }
  await p.locator(".next-action h3").waitFor();
}
const put = (p) =>
  p.waitForResponse(
    (r) => r.url().endsWith("/learning-path") && r.request().method() === "PUT",
  );
const edit = async (p, mode) => {
  await p.locator(".route-settings").click();
  const settings = p.getByRole("dialog", { name: "调整学习路线" });
  await settings.getByRole("button", { name: new RegExp(mode) }).click();
  return settings;
};
const save = async (p) => {
  const [reply] = await Promise.all([put(p), btn(p, "保存路线").click()]);
  assert.equal(reply.status(), 200);
  return reply.json();
};
let active;
try {
  const p = (active = await page());
  const noAuto = [];
  p.on("request", (r) => {
    if (
      r.method() === "POST" &&
      /\/(agent-runs|tutor\/requests)$/.test(r.url())
    )
      noAuto.push(r.url());
  });
  await sign(p, true);
  await p
    .getByLabel("描述你的学习目标")
    .fill("PECS 中 extends 和 super 怎么选？再看类型擦除。");
  await p.locator(".topic-switch").filter({ hasText: "G12" }).waitFor();
  await shot(p, "home");
  for (const w of [320, 390, 768, 1366]) await size(p, w, 900, "home");
  await btn(p, "查看学习大纲").click();
  const outline = p.getByRole("dialog", { name: "确认学习大纲" });
  await outline.locator(".link-route").filter({ hasText: "PECS" }).waitFor();
  assert.match(await outline.locator(".link-route").innerText(), /擦除/);
  await shot(p, "outline");
  const [reply] = await Promise.all([put(p), btn(outline, "进入课堂").click()]);
  assert.equal(reply.status(), 200);
  const selected = await reply.json();
  assert.deepEqual(selected.targetIds.length, 2);
  assert.equal(selected.targetIds[0], selected.bookmark.conceptId);
  await p.getByRole("region", { name: "我的课件播放器" }).waitFor();
  assert.equal(noAuto.length, 0);
  check(
    "G12 then G14 from goal to editable outline, no automatic model or study task",
  );
  await shot(p, "classroom");
  for (const w of [320, 390, 768, 1366]) {
    await size(p, w, 880, "classroom");
    if (w === 390) {
      await shot(p, "phone");
      await btn(p, "学习路线").click();
      await p.locator("#classroom-route").waitFor({ state: "visible" });
      await btn(p, "收起路线").click();
      await btn(p, "展开本节页面").click();
      await p.locator(".maic-page-list").waitFor({ state: "visible" });
      await btn(p, "展开本节页面").click();
    }
  }
  check("Phone lesson, route and page picker");
  await btn(p, "查看完整学习路径").click();
  await edit(p, "先测再学");
  await shot(p, "settings");
  const diag = await save(p);
  assert.equal(diag.mode, "DIAGNOSE");
  await p
    .locator(".classroom-next strong")
    .filter({ hasText: "PECS" })
    .waitFor();
  await btn(p.locator(".classroom-next"), "做一道练习").click();
  const select = p.locator(".lesson-practice select").first();
  await select.waitFor();
  const first = await select.inputValue();
  const id = await select
    .locator("option")
    .evaluateAll(
      (rows) => rows.find((r) => r.textContent.includes("整数列表"))?.value,
    );
  assert.ok(id);
  if (id !== first) {
    await select.selectOption(id);
    await p.waitForURL("**exercise=" + id);
  }
  await p.locator(".question-card input[type=radio]").first().waitFor();
  await btn(p, "查看完整学习路径").click();
  const [pinned] = await Promise.all([put(p), btn(p, "设为续学点").click()]);
  assert.equal((await pinned.json()).bookmark.exerciseId, id);
  await btn(p, "收起路线").click();
  check(
    "Diagnosis jumps to a specific exercise, server bookmark retains exact question",
  );
  const q = (active = await page());
  await sign(q, false);
  await q.getByRole("button", { name: /回到续学点.*PECS.*练习/ }).click();
  await q.waitForURL("**exercise=" + id);
  assert.equal(
    await q.locator(".lesson-practice select").first().inputValue(),
    id,
  );
  check("Second browser reopens exact practice without original storage");
  const choice = q.locator(".question-card input[type=radio]");
  async function submitQuestion(exerciseId) {
    const [response] = await Promise.all([
      q.waitForResponse(
        (r) => r.url().endsWith("/attempts") && r.request().method() === "POST",
      ),
      btn(q, "提交作答").click(),
    ]);
    assert.ok(response.ok());
    assert.equal(response.request().postDataJSON().exerciseId, exerciseId);
    const receipt = await response.json();
    assert.equal(receipt.exerciseId, exerciseId);
    assert.equal(receipt.status, "GRADED");
    return receipt;
  }
  await choice.first().check();
  const failed = await submitQuestion(id);
  await btn(q, "换一道题验证").waitFor();
  assert.match(await q.locator(".feedback .score").innerText(), /^0/);
  await q.locator(".feedback").scrollIntoViewIfNeeded();
  await shot(q, "feedback");
  await btn(q, "请导师分析错因").click();
  assert.ok(await q.getByLabel("附上本节最近一次关联作答").isChecked());
  assert.match(await q.locator("#tutor-question").inputValue(), /忽略的条件/);
  await btn(q, "对照反例").click();
  assert.equal(
    await q.getByLabel("提示深度", { exact: false }).inputValue(),
    "3",
  );
  const [ask, ctx] = await Promise.all([
    q.waitForResponse(
      (r) =>
        r.url().endsWith("/tutor/requests") && r.request().method() === "POST",
    ),
    q.waitForResponse(
      (r) => r.url().endsWith("/context") && r.request().method() === "POST",
    ),
    btn(q, "发送问题").click(),
  ]);
  assert.ok(ask.ok() && ctx.ok());
  const body = ask.request().postDataJSON();
  assert.ok(body.attemptId);
  assert.equal(body.attemptId, failed.id);
  assert.equal(body.mode, "EVIDENCE_ONLY");
  assert.deepEqual(ctx.request().postDataJSON(), {
    attemptIds: [body.attemptId],
    artifactIds: [],
  });
  await q.locator(".tutor-message .preserve-text").first().waitFor();
  check("Incorrect answer to contextual tutor, no implicit file attachments");
  async function checkLearningSignal(attempts, independent) {
    const tutor = q.getByRole("complementary", { name: "课堂导师" });
    await btn(tutor, "下一步").click();
    const [response, snapshot] = await Promise.all([
      q.waitForResponse(
        (r) =>
          r.url().endsWith("/tutor/requests") &&
          r.request().method() === "POST",
      ),
      q.waitForResponse(
        (r) => r.url().endsWith("/context") && r.request().method() === "POST",
      ),
      btn(tutor, "发送问题").click(),
    ]);
    assert.ok(response.ok() && snapshot.ok());
    const input = response.request().postDataJSON();
    assert.equal(input.focus.intent, "NEXT_STEP");
    assert.equal(input.focus.conceptId, selected.bookmark.conceptId);
    assert.equal(input.focus.includeHistory, false);
    assert.ok(!input.attemptId);
    assert.deepEqual(snapshot.request().postDataJSON().attemptIds ?? [], []);
    const label =
      "已判分 " + attempts + " 次，独立答对 " + independent + " 个题组";
    const request = await response.json();
    const turn = tutor.locator('[data-turn="' + request.id + '"]');
    const proposal = turn.locator(".mentor-proposal");
    try {
      await proposal.getByRole("button", { name: /^前往/ }).waitFor();
    } catch (error) {
      const receipt = await q.request.get(
        url + "/api/v1/tutor/requests/" + request.id,
      );
      if (receipt.ok()) {
        const reply = await receipt.json();
        console.error(
          "Next step",
          reply.status,
          reply.sourceState,
          reply.proposal?.basis,
        );
      }
      console.error("Corresponding turn", await turn.allInnerTexts());
      throw error;
    }
    const stats = proposal.getByRole("group", { name: "本节学习依据" });
    assert.deepEqual(await stats.locator("b").allTextContents(), [
      String(attempts),
      String(independent),
    ]);
    assert.ok((await stats.textContent()).includes(label));
    const receipt = await q.request.get(
      url + "/api/v1/tutor/requests/" + request.id,
    );
    assert.ok(receipt.ok());
    const result = await receipt.json();
    assert.equal(result.status, "COMPLETED");
    assert.equal(result.proposal.intent, "NEXT_STEP");
    assert.equal(result.proposal.origin, "COURSE");
    assert.equal(result.proposal.conceptId, selected.bookmark.conceptId);
    assert.ok(result.proposal.basis.includes(label));
    assert.equal(result.proposal.value, independent ? "lab" : "practice");
    (outcome.advice ??= []).push({
      basis: result.proposal.basis,
      activity: result.proposal.value,
    });
  }
  await checkLearningSignal(1, 0);
  const oldPrompt = await q.locator(".question-prompt").innerText();
  await btn(q, "换一道题验证").click();
  await q.waitForURL(
    (u) => u.hash.includes("exercise=") && !u.hash.includes(id),
  );
  // Hash navigation can finish before the replacement question has mounted.
  // Match its exact id, not just any different exercise or the old select.
  const target = new URLSearchParams(q.url().split("?").at(-1)).get("exercise");
  assert.ok(target && target !== id);
  await q.waitForFunction(
    (expected) =>
      document.querySelector(".lesson-practice select")?.value === expected,
    target,
  );
  const variant = await q
    .locator(".lesson-practice select")
    .first()
    .inputValue();
  assert.equal(variant, target);
  assert.notEqual(variant, id);
  const prompt = await q.locator(".question-prompt").innerText();
  assert.ok(prompt.trim());
  assert.notEqual(prompt, oldPrompt);
  console.log(prompt.slice(0, 120));
  await shot(q, "variant");
  check("Different exercise from the same chapter opens");
  await q.getByRole("radio", { name: /ArrayList<Object>/ }).check();
  const solved = await submitQuestion(variant);
  assert.notEqual(solved.id, failed.id);
  assert.equal(solved.hintLevel, 0);
  await btn(q, "做一次项目迁移").waitFor();
  assert.match(await q.locator(".feedback .score").innerText(), /^100/);
  await checkLearningSignal(2, 1);
  check(
    "Tutor advice updates from one failed attempt to an independently solved variant without resending the answer",
  );
  await size(q, 320, 800, "answered");
  await size(q, 1366, 900, "answered");
  await btn(q, "做一次项目迁移").click();
  await q.getByText("JAVA 项目实训 · G12", { exact: true }).waitFor();
  const steps = q.getByRole("navigation", { name: "项目学习步骤" });
  assert.equal(await steps.getByRole("button").count(), 7);
  check(
    "Independent correct variant opens the matching seven-step G12 project",
  );
  await q.getByRole("link", { name: "学习首页", exact: true }).click();
  await edit(q, "动手应用");
  await save(q);
  await q.locator(".route-settings").filter({ hasText: "动手应用" }).waitFor();
  await p.getByRole("link", { name: "学习首页", exact: true }).click();
  await p.locator(".route-settings").filter({ hasText: "动手应用" }).waitFor();
  // Hold just the first tab's outgoing save until the second writer commits.
  // Keep background reads live. Both writes and the 409 must come from the server.
  const older = await edit(p, "先测再学");
  await edit(q, "复习巩固");
  let resume;
  const gate = new Promise((resolve) => {
    resume = resolve;
  });
  const endpoint = "**/learning-path";
  const holdWrite = async (route) => {
    if (route.request().method() === "PUT") await gate;
    await route.continue();
  };
  await p.route(endpoint, holdWrite);
  let review;
  active = p;
  try {
    const firstSave = put(p);
    await Promise.all([
      p.waitForRequest(
        (r) => r.url().endsWith("/learning-path") && r.method() === "PUT",
      ),
      btn(older, "保存路线").click(),
    ]);
    active = q;
    review = await save(q);
    resume();
    const stale = await firstSave;
    assert.equal(stale.status(), 409);
    assert.equal(review.mode, "REVIEW");
    await q
      .locator(".route-settings")
      .filter({ hasText: "复习巩固" })
      .waitFor();
    check("Changing mode preserves ordered goals and bookmark");
    assert.deepEqual(review.targetIds, selected.targetIds);
    assert.equal(review.bookmark.exerciseId, id);
  } finally {
    resume();
    await p.unroute(endpoint, holdWrite);
  }
  await q.emulateMedia({ colorScheme: "dark" });
  await size(q, 390, 844, "home-dark-preference");
  await shot(q, "phone-home");
  active = p;
  await btn(older, "重新读取").click();
  await btn(older, "保留我的选章和方式").waitFor();
  assert.match(await older.innerText(), /最新路线为复习巩固/);
  await shot(p, "conflict");
  await btn(older, "保留我的选章和方式").click();
  const merged = await save(p);
  assert.equal(merged.revision, review.revision + 1);
  assert.equal(merged.mode, "DIAGNOSE");
  assert.deepEqual(merged.targetIds, selected.targetIds);
  assert.deepEqual(merged.bookmark, review.bookmark);
  check(
    "Two browsers reject a stale edit, preserve the draft and explicitly reconcile the latest revision",
  );
  assert.deepEqual(outcome.errors, []);
  outcome.result = "PASS";
} catch (e) {
  if (active) {
    await shot(active, "failure").catch(() => {});
    console.error(
      (
        await active
          .locator("body")
          .innerText()
          .catch(() => "")
      ).slice(-740),
    );
  }
  throw e;
} finally {
  await browser.close();
  await writeFile(
    path.join(folder, "result.json"),
    JSON.stringify(outcome, null, 2) + "\n",
  );
}
