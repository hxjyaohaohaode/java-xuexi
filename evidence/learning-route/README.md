# 单个知识点如何接续到下一次学习

本地基线是 `7cbe30b1`。测试使用合成学生、一次性数据库和本机 CPU 模型。未覆盖真实学生的成绩变化、生产部署、供应商账单或全部安全风险。设计与调研见[课堂路线](../../docs/28-learning-route.md)，完整方法清单及源码摘要见[联动验收](../runtime-review.md)。

## 从问题走到项目

| 学员动作 | 观察结果 |
| --- | --- |
| [输入 PECS 和类型擦除](home.png) | 先显示 G12，继续保留 G14。可以改选章节。当前目标尚未确认时，原有的下一步仍可访问 |
| [核对大纲](outline.png) | 进入课堂后保存选章顺序和续学点。此操作没有提交模型请求或创作任务 |
| [阅读课件](classroom.png)与[手机宽度阅读](phone.png)、[手机宽度返回首页](phone-home.png) | 页面、来源和章节工具可在同一课堂使用。在 390 像素宽度打开了路线和本节页面目录 |
| [先测再学](settings.png) | 选择“整数列表”那道题作为续学点。从另一个独立浏览器上下文登录，回到相同题号。未把未提交答案当作可跨设备恢复的内容 |
| [答错后的反馈](feedback.png) | 按真实得分进入导师，使用反例方式，绑定刚才的作答，附件列表为空。此轮使用本地证据，未调用模型 |
| [改做另一道题](variant.png) | 独立答对后进入对应的 G12 名单转移项目，核实项目有七步。没有用第一次的错误或提示伪造独立掌握 |
| [两处修改冲突](conflict.png) | 第二处先保存复习模式，第一处提交过期版本收到 HTTP 409。重新读取后可保留自己的选择，并继续使用当前续学点 |

## 运行记录

本轮最终包的 SHA-256 为 `cc0aec20c4a801489a7326a62597a96f1e9c2119f0c547cf31aadbdee9de80ae`。桌面宿主是 Windows，MySQL 与需要隔离的执行测试使用 Linux 容器。以下项目相互有覆盖，不相加计算覆盖率。

| 项目 | 实测结果 |
| --- | --- |
| Java 17.0.21.1，Maven 3.9.11 | 510 项全部通过，0 失败、0 错误、0 跳过。前端改动时产生过一份失配回执，未纳入最终汇总 |
| TypeScript、Vitest 和打包 | 31 个单元测试文件，92 项通过。Chromium 25 组，DOM 与真实 HTTP 联调 24 段。两种浏览器驱动核对相同包和各自输出摘要 |
| H2 与 MySQL 8.4.13 | H2 162 项检查、278 次 HTTP 请求。MySQL 177 项检查、269 次请求。覆盖应用停止、重启和真实持久化。MySQL 另有 216 项结构约束检查及 2、15、22、84 项原生业务测试 |
| 路线专测 | [H2](h2-route.json) 和 [MySQL](mysql-route.json) 各 9 段，分别检查 11 种场景和宽度的组合，未出现文档水平溢出。MySQL 环境的 Chromium 无外网，联网标记为假。检查窗口宽度涵盖 320、390、768、1366 像素 |
| [从旧库升级](demo-upgrade.json) | 使用原提交打包的 V019 H2 个人课件。V020 保留账号、发布版、16 章和原课件，支持首次保存路线。再次重启，原课件及续学题与之前一致。未操作真实用户数据库 |
| [个性化教学任务](model-editions.json) | 在升级后的中间包 `36604c05` 上，Qwen3-0.6B-Q8_0 分别针对篮球和天文完成 G06，同一课下各 4 次真实模型响应，产出 13 页和 12 页。规划、两位专家与审阅各有调用，幻灯片排版没有另计一次模型请求。这次试验先于模型上界纠错与前端离线修正。没有据此宣称对最终包复跑了这组双人任务 |
| [G12 课堂导师](mentor.json) | 最终包通过浏览器在课堂中使用 Qwen3-0.6B-Q8_0 重问原题，模型调用完成。3 条课程证据有效，计量 2786 个令牌。服务端识别矛盾并[显示课程反例](mentor.png)。保存为学习文档、重新读取草稿时正文与已纠正的答案一致，原错误结论未进入稿件 |
| [代码实验与导师](program.json) | 最终包和隔离容器完成 2 次 Java 运行与 1 次 Python 运行，比较带警告的结果。浏览器再用兴趣课件代码复现编译错误，改正后得到预期输出。刷新后草稿、运行记录和导师提问入口可用 |

## 辨别回答质量和调用成功

- [首次实测](mentor-before.json)中，模型答复否认了 `Integer` 是 `Number` 的子类。服务调用成功、返回三条有效证据和结算 2786 个令牌，都没有证明该结论正确。这次失败已单独保留。
- 现针对课程中明确的数值上界冲突提供课程反例，检查范围、误报与漏报见[导师类型核对](../../docs/28-learning-route.md#课堂导师的类型核对)。[Java 17 编译记录](bound-examples.json)覆盖 Byte、Short、Integer、Long、Float、Double，六组均可读取并清空，加入对应写入语句后仅在预期的第七行被编译器拒绝。自动检查没有评估其他任意模型表述和学生的长期成绩。
- 体验入口运行在仅本机可访问的独立 H2 数据库，默认使用证据检索。模型和独立代码运行服务仅在一次性容器中验收，常驻预览没有这两项能力。

## 复现中暴露的问题

- 首页推荐晚到时会替换进入课堂的按钮。现保留同一控件，更新目标和文字，追加组件回归。旧版通用浏览器测试成功没有排除这个时序问题。
- 无外网的 Chromium 能访问回环 API，但 `navigator.onLine` 为假。原先所有写请求在浏览器里被拦截，注册无法完成。回环入口现在依据真实请求结果处理，远端仍在离线时拦截写入。两类地址各有回归用例。
- [真实隔离编译](worker.json)最初在正常代码编译和隐藏用例上失败。降低短生命周期 javac 的启动开销后，保持原有时限重新跑通 33 项，归属于此次验证的容器剩余 0 个。单机结果不代表生产延迟分布或逃逸审计。
- 依赖核查覆盖打入 JAR 的运行库和 npm 锁文件。旧包 65 个运行库中有 [7 个版本命中 OSV](baseline-matches.json)。对升级包重新按实际打包内容核查，[80 个运行库](runtime-libraries.json)在查询时均未命中 OSV。[npm 审计](npm.json)从 2 项低危、1 项中危变为 0 项。版本命中还需判断实际可达性，零命中也不能排除未知漏洞。未向审计服务发送作业、私有文档、密钥或源代码。
- 升至 Spring Boot 4.1.3 后，MVC 保留 Jackson 2.21.9，避免破坏已持久化的课件、签名和校验行为。此兼容层需要后续迁移。依据见 [Spring Boot 的 JSON 支持](https://docs.spring.io/spring-boot/4.1/reference/features/json.html)。Flyway 日志提示 H2 2.4.240 高于该版本最近核验的 2.3.232。重启与升级实测已通过，仍保留兼容性提示。

- [中间包并行运行](worker-load.json)时，第二个 Java 警告样例返回 TIMED_OUT。相同包独立重跑通过。保留资源和时限约束，尚未建立高并发下的服务保证。
- [一次并行测试](parallel-run.json)期间 Docker 与 WSL 短时无响应。MySQL HTTP 回执已通过，随后浏览器路线脚本超过 180 秒，模型请求返回 FAILED。环境自行恢复后，在原时限下分别运行 MySQL 浏览器路线与模型复测，均通过。没有用失败的回执推断通过。

## 如何复查

先按[完整门禁顺序](../runtime-review.md)生成 JAR。以下附加检查均使用专用测试环境，浏览器会创建新账号和作答。升级脚本用原包创建旧库，再把同一份临时库交给新包，最后重启。依赖核查的 `--osv` 只向 OSV 发送公开的 Maven 包名和版本。

```sh
node scripts/verify_learning_route.mjs http://127.0.0.1:18768
python scripts/verify_demo_upgrade.py --before "$BASELINE_JAR" --after "$JAR"
python scripts/audit_runtime_jars.py --jar "$JAR" --repository "$MAVEN_CACHE" --osv --output .work/runtime-libraries.json
python scripts/verify_live_classroom.py --jar "$JAR" --model "$GGUF" --server "$LLAMA_SERVER" --report .work/model-verification.json
python scripts/verify_bound_examples.py
node scripts/verify_mentor_review.mjs "$LOCAL_MODEL_DEMO"
node frontend/tests/program-runtime.mjs "$JAR"
```

模型验收需要兼容的本地权重与推理服务。代码实验浏览器验收需要独立 Linux Docker 环境与 Playwright Chromium。课堂的代码执行代理独立于 API，学员程序不在 API 进程中运行。手机结果来自 Chromium 的视口模拟。尚未做实体手机、读屏设备或正式课堂访谈。
