// Disposable classroom with a local inference server. Sends one synthetic MODEL question.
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
const out = path.resolve(process.argv[3] || ".work/mentor-review");
await mkdir(out, { recursive: true });
const browser = await chromium.launch();
const username = "mentor-" + randomUUID().slice(0, 16);
const password = "Learn-" + randomUUID();
const question =
  "PECS 中为什么 List<? extends Number> 可以读出 Number，却不能安全写入 Integer？给一个编译反例。";
const report = {
  result: "FAIL",
  question,
  scope:
    "G12, one synthetic MODEL conversation. Checks the observed hierarchy error, sources, metering and saved text. Does not certify arbitrary claims.",
};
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
  const first = await sign(true);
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
  await first.close();
  const p = await sign(false);
  const click = (name) => p.getByRole("button", { name, exact: true }).click();
  const capabilities = await (
    await p.request.get(base + "/api/v1/capabilities")
  ).json();
  assert.ok(
    capabilities.enabled.includes("TUTOR_MODEL"),
    "Requires a configured local tutor model",
  );
  await p.getByRole("button", { name: /回到续学点.*PECS/ }).click();
  await p.getByRole("region", { name: "我的课件播放器" }).waitFor();
  const mode = p.getByLabel("回答方式");
  assert.equal(await mode.inputValue(), "EVIDENCE_ONLY");
  await mode.selectOption("MODEL");
  await click("对照反例");
  await p.getByLabel("输入你的问题").fill(question);
  const [response] = await Promise.all([
    p.waitForResponse(
      (r) =>
        r.url().endsWith("/tutor/requests") && r.request().method() === "POST",
    ),
    click("发送问题"),
  ]);
  assert.equal(response.request().postDataJSON().mode, "MODEL");
  assert.ok(response.ok());
  const request = await response.json();
  let reply;
  for (let i = 0; i < 140; i++) {
    const messages = await p.request.get(
      base +
        "/api/v1/tutor/conversations/" +
        request.conversationId +
        "?limit=100",
    );
    assert.ok(messages.ok());
    reply = (await messages.json()).messages.find((m) => m.id === request.id);
    if (reply?.completedAt || reply?.answer || reply?.errorCode) break;
    await p.waitForTimeout(1900);
  }
  // A terminal failure must keep its public reason and metering in the evidence.
  Object.assign(report, {
    status: reply?.status,
    errorCode: reply?.errorCode,
    mode: reply?.mode,
    sourceState: reply?.sourceState,
    usage: reply?.usage,
    evidence: reply?.evidenceRefs?.length,
  });
  assert.equal(reply?.status, "COMPLETED");
  assert.equal(reply.mode, "MODEL");
  assert.ok(
    reply.answer &&
      reply.evidenceRefs.length &&
      reply.usage.usedTokens > 0 &&
      reply.sourceState === "CURRENT",
  );
  const corrected = reply.limitations.includes("已用课程反例替换");
  Object.assign(report, {
    status: reply.status,
    mode: reply.mode,
    sourceState: reply.sourceState,
    evidence: reply.evidenceRefs.length,
    usage: reply.usage,
    requestedHintLevel: reply.hintLevel,
    courseCorrection: corrected,
  });
  const error = /Integer\s*(?:不是|并非)\s*Number\s*的子类/;
  assert.doesNotMatch(reply.answer, error);
  if (corrected) {
    assert.match(reply.answer, /Integer 是 Number 的子类/);
    assert.match(reply.answer, /List<Double>/);
    assert.match(reply.answer, /编译不通过/);
  }
  const save = p.getByRole("button", { name: "保存为学习文档", exact: true });
  await save.scrollIntoViewIfNeeded();
  await p.screenshot({
    path: path.join(out, "mentor-local.png"),
    animations: "disabled",
  });
  const [saved] = await Promise.all([
    p.waitForResponse(
      (r) =>
        r.url().endsWith("/tutor/requests/" + request.id + "/document") &&
        r.request().method() === "POST",
    ),
    save.click(),
  ]);
  assert.ok(saved.ok());
  const doc = await saved.json();
  const content = await p.request.get(
    base +
      "/api/v1/artifacts/" +
      doc.artifactId +
      "/revisions?revision=" +
      doc.revision,
  );
  assert.ok(content.ok());
  const draft = await content.json();
  assert.equal(draft.reviewStatus, "DRAFT");
  const block = draft.content.blocks.find((row) => row.id === "answer");
  assert.equal(block.text, reply.answer);
  assert.doesNotMatch(JSON.stringify(draft.content), error);
  report.savedAsDraft = true;
  report.result = "PASS";
} finally {
  await browser.close();
  await writeFile(
    path.join(out, "model-mentor.json"),
    JSON.stringify(report, null, 2) + "\n",
  );
  console.log(report);
}
