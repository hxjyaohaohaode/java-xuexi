import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';

// Real private uploads, immutable arrangements and revocation; no response interception.
export async function verifyOpenmaicExperience(browser, base, monitor, screenshot) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  page.setDefaultTimeout(25000);
  monitor(page);
  const filename = '课堂参考.md';
  const text =
    '# 我的泛型参考\nList<Integer> 不能赋给 List<Number>。\n' +
    '资料正文。'.repeat(90) +
    '末尾全文校验词';
  const bytes = Buffer.from(text);
  const get = async (path) => {
    const response = await context.request.get(base + '/api/v1' + path);
    assert.equal(response.status(), 200, path);
    return response.json();
  };
  try {
    await page.goto(base);
    await page.getByRole('button', { name: '注册', exact: true }).click();
    await page
      .getByLabel('用户名', { exact: false })
      .fill('library_' + randomUUID().replaceAll('-', '').slice(0, 20));
    await page.getByLabel('密码', { exact: true }).fill('Library-' + randomUUID());
    await page.getByRole('button', { name: '注册并进入', exact: true }).click();
    await page.getByLabel('工作空间名称', { exact: true }).fill('资料与大纲联动验收');
    await page.getByRole('button', { name: '创建工作空间', exact: true }).click();
    await page.getByRole('heading', { name: '把好奇，变成真正的理解。', exact: true }).waitFor();
    const workspace = await page.locator('#workspace-select').inputValue();
    await page
      .getByRole('region', { name: '课程章节', exact: true })
      .getByRole('button', { name: /^进入课堂 / })
      .first()
      .waitFor();
    await screenshot(page, 'openmaic-home-desktop.png');
    await page.getByRole('link', { name: '资料库', exact: true }).click();
    await page.getByRole('heading', { name: '资料库', exact: true }).waitFor();
    await page.getByRole('button', { name: '新建文件夹', exact: true }).click();
    await page.getByLabel('文件夹名称', { exact: true }).fill('验收资料夹');
    await page.getByRole('button', { name: '创建文件夹', exact: true }).click();
    await page
      .getByRole('dialog', { name: '新建文件夹', exact: true })
      .waitFor({ state: 'hidden' });
    const uploaded = page.waitForResponse(
      (r) => r.request().method() === 'POST' && r.url().endsWith('/materials'),
    );
    const choosing = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: '上传资料', exact: true }).click();
    await (await choosing).setFiles({ name: filename, mimeType: 'text/markdown', buffer: bytes });
    const receipt = await uploaded;
    assert.equal(receipt.status(), 201);
    const material = await receipt.json();
    assert.equal(material.folder, '验收资料夹');
    await page.getByRole('heading', { name: '课堂参考', exact: true }).waitFor();
    const searched = page.waitForResponse(
      (r) =>
        r.request().method() === 'GET' && r.url().includes(encodeURIComponent('末尾全文校验词')),
    );
    await page.getByLabel('搜索我的资料', { exact: true }).fill('末尾全文校验词');
    assert.equal((await (await searched).json()).items[0].id, material.id);
    await page.getByRole('heading', { name: '课堂参考', exact: true }).waitFor();
    assert.ok(!material.excerpt.includes('末尾全文校验词'));
    const original = await context.request.get(base + material.downloadPath);
    assert.equal(original.status(), 200);
    assert.deepEqual(await original.body(), bytes);
    await page.getByLabel('搜索我的资料', { exact: true }).fill('');
    await page.getByRole('button', { name: '移动 ' + filename, exact: true }).click();
    await page.getByLabel('目标文件夹', { exact: false }).selectOption('');
    const moved = page.waitForResponse(
      (r) => r.request().method() === 'PATCH' && r.url().endsWith('/materials/' + material.id),
    );
    await page.getByRole('button', { name: '移动资料', exact: true }).click();
    assert.equal((await moved).status(), 200);
    await page.getByRole('button', { name: '全部资料', exact: true }).click();
    await page.getByRole('heading', { name: '课堂参考', exact: true }).waitFor();
    const listed = await get(`/workspaces/${workspace}/materials?limit=100`);
    assert.equal(listed.items.find((item) => item.id === material.id).revision, 2);
    await page.getByRole('link', { name: '学习首页', exact: true }).click();
    await page.getByRole('button', { name: '选择参考资料', exact: true }).click();
    const picker = page.getByRole('dialog', { name: '选择参考资料', exact: true });
    await picker.getByRole('checkbox', { name: /课堂参考/ }).check();
    await picker.getByRole('button', { name: /确定.*1 份/ }).click();
    await page
      .getByLabel('描述你的学习目标', { exact: true })
      .fill('用球队名单解释这份参考资料，再让我预测代码结果。');
    const generated = page.waitForResponse(
      (r) => r.request().method() === 'POST' && /\/courseware\/[a-f0-9-]+$/.test(r.url()),
    );
    const snapshot = page.waitForResponse(
      (r) => r.request().method() === 'POST' && r.url().endsWith('/context'),
    );
    await page.getByRole('button', { name: '查看学习大纲', exact: true }).click();
    const created = await generated;
    assert.equal(created.status(), 201);
    const plan = await created.json();
    const frozen = await (await snapshot).json();
    assert.equal(created.request().postDataJSON().snapshotId, frozen.id);
    assert.ok(
      frozen.references.some(
        (ref) => ref.kind === 'ARTIFACT' && ref.id === material.artifactId && ref.revision === 1,
      ),
    );
    const outline = page.getByRole('dialog', { name: '确认学习大纲', exact: true });
    assert.ok(plan.scenes.length > 1);
    await outline.getByRole('button', { name: '下移活动 1', exact: true }).click();
    const saved = page.waitForResponse(
      (r) => r.request().method() === 'POST' && r.url().endsWith('/arrange'),
    );
    await outline.getByRole('button', { name: '保存大纲', exact: true }).click();
    const edited = await saved;
    assert.equal(edited.status(), 201);
    const arranged = await edited.json();
    assert.equal(arranged.revision, plan.revision + 1);
    assert.equal(arranged.scenes[0].key, plan.scenes[1].key);
    const originalPlan = await get(
      `/workspaces/${workspace}/courseware/${plan.conceptId}?planId=${plan.id}`,
    );
    assert.deepEqual(originalPlan.scenes, plan.scenes);
    await outline.getByRole('button', { name: '进入课堂', exact: true }).click();
    await page.getByRole('region', { name: '我的课件播放器', exact: true }).waitFor();
    assert.equal(
      (await get(`/workspaces/${workspace}/courseware/${plan.conceptId}`)).id,
      arranged.id,
    );
    await page.reload();
    await page.getByRole('region', { name: '我的课件播放器', exact: true }).waitFor();
    assert.equal(
      (await get(`/workspaces/${workspace}/courseware/${plan.conceptId}`)).id,
      arranged.id,
    );
    await page.getByRole('link', { name: '项目实训', exact: true }).click();
    await page.getByRole('heading', { name: '做出一个能运行的小作品。', exact: true }).waitFor();
    await page.getByRole('button', { name: '开始项目', exact: true }).first().click();
    const steps = page.getByRole('navigation', { name: '项目学习步骤' }).getByRole('button');
    await steps.nth(6).waitFor();
    assert.equal(await steps.count(), 7);
    await page.getByRole('link', { name: '资料库', exact: true }).click();
    await page.getByRole('heading', { name: '课堂参考', exact: true }).waitFor();
    await page.setViewportSize({ width: 390, height: 850 });
    await screenshot(page, 'openmaic-library-mobile.png');
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.getByRole('button', { name: '撤回 ' + filename, exact: true }).click();
    const removed = page.waitForResponse(
      (r) => r.request().method() === 'DELETE' && r.url().endsWith('/assets/' + material.assetId),
    );
    await page.getByRole('button', { name: '确认撤回资料', exact: true }).click();
    assert.ok((await removed).ok());
    await page.getByText('资料已撤回，相关引用会按来源状态重新核对。', { exact: true }).waitFor();
    assert.equal((await get(`/workspaces/${workspace}/materials?limit=100`)).items.length, 0);
    assert.equal((await context.request.get(base + material.downloadPath)).status(), 410);
    const version = await get(`/artifacts/${material.artifactId}/revisions?revision=1`);
    assert.equal(version.reviewStatus, 'STALE');
    return {
      privateOriginalSha256: createHash('sha256').update(bytes).digest('hex'),
      fullTextSearch: true,
      versionedFolderMove: true,
      frozenMaterialSource: true,
      immutableOutline: true,
      reloadPreservesArrangement: true,
      projectSteps: 7,
      originalRevocation: true,
    };
  } finally {
    await context.close();
  }
}
