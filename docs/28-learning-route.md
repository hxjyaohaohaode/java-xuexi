# 从一个问题开始的泛型课堂

本地代码基于 `7cbe30b1`。本页区分产品依据、可复现的操作与尚待验证的教学效果。最终包和环境回执见[本次运行记录](../evidence/learning-route/README.md)。

## 走完一轮

1. 在学习首页输入“PECS 中 extends 和 super 怎么选？再看类型擦除。”。检查章节提示选择了 G12。可以指定另一个章节，也可以附上自己的资料。看大纲时先核对主题和来源，再移动活动。勾选“进入时设为学习目标和续学点”会保存目标顺序，取消勾选则保留原路线。
2. 进入 G12。如果更需要基础解释，按“循序学习”的建议从 G01 补起。已有基础时在“路线”里选“先测再学”，打开给出的具体题目。路线中的“前置”只是建议，随时可以跳回目标。选择“设为续学点”可在另一台设备登录后打开同一章、同一种活动和同一道练习。
3. 在复制列表题中先判断源与目的地。选错后，可从判分结果直接补读上界通配符、请导师对照反例，或换一道没有接触过的下界题。点“请导师分析错因”后仍可编辑问题、取消附上作答，最后自行发送。需要替换课件时再点“依据这次反馈更新课件”。
4. 独立答对后，选择“做一次项目迁移”，检查复制函数如何接收不同列表。代码实验、项目、原文、笔记、复盘和创作保留章节入口。已用完新题时改做复盘或代码变式。复习页区分到期、待处理和已完成的记录。点击、阅读、使用提示和重复答题均不能作为新增独立答对的证明。
5. 在首页可以直接回到已保存的续学点，也可以采纳根据新记录变化的建议。移除续学点不会删掉作答。服务端续学点不包括未提交的作答、代码草稿和逐页讨论，这些状态仍按相应浏览器存储范围恢复。

## 路线、来源与故障

| 场景 | 处理 | 对应实现 |
| --- | --- | --- |
| 先测、补基础、应用、复习 | 最多按顺序挑选 16 个章节。没有选章时参考主动目标及学习证据。新目标可直接进入，前置按图遍历并去重。推荐显示理由 | [选章匹配](../frontend/src/learningRoute.ts)、[路径计算](../backend/src/main/java/io/typeforge/learning/PersonalLearningPath.java) |
| 目标有歧义 | 首页利用课程标题、编号和本课常用写法提出候选，显式选章优先。没有命中时说明所用章节。规则会漏掉隐喻和复杂否定，使用者可改选 | [首页](../frontend/src/pages/Home.tsx) |
| 旧设备写入或网络重试 | 工作空间加锁，带 revision 写入。连续同值重试可取回已保存版本。旧版本改写返回 409，界面保留选择并提供合并最新续学点的入口 | [路线服务](../backend/src/main/java/io/typeforge/learning/LearningRoute.java)、[路线编辑](../frontend/src/components/RouteControls.tsx) |
| 作答后立即请求建议 | 两项计数从同一批已判分作答读取。独立答对按未受提示和重做影响的题组去重。后续独立答对另一题组时，建议能及时体现这次进展，不会在查询时改写原复习记录 | [路径计算](../backend/src/main/java/io/typeforge/learning/PersonalLearningPath.java)、[延迟更新测试](../backend/src/test/java/io/typeforge/InteractiveLearningTest.java) |
| 不同账号、空间与发布版 | 写入校验会话、CSRF、归属、当前发布成员、题目与章节关系。路线、进度与作答各有独立来源。账号下已看提示或已提交的题族不再标作新题，不返回其他空间的作答明细 | [控制器](../backend/src/main/java/io/typeforge/learning/ReadingController.java)、[迁移 V020](../database/V020__learning_route.sql) |
| 私人文档、笔记、已有课件 | 首页与导师界面各可选至多四份资料。默认上下文排除直接上传的私人文档。主动续编会校验旧版本和来源，资料已换版或撤回须重新核对。普通上下文仍可能包含空间记忆及其他作品。模型模式下须留意发送的所选摘录 | [工作空间](../backend/src/main/java/io/typeforge/workspace/WorkspaceService.java)、[续编](../backend/src/main/java/io/typeforge/learning/PersonalCourseware.java) |
| 无模型、缺少编译服务 | 本地证据检索可用，标明没有模型参与。启发、对照和复盘先生成可改的问题草稿。模型生成沿用受限的规划、讲解、审阅流程。无独立执行服务时禁用运行，用户代码不进 API JVM | [导师](../frontend/src/pages/Tutor.tsx)、[实验代理](../workers/compiler/server.py) |
| 无外网但本机课堂可用 | 浏览器的联网标记可能为假。本机回环地址仍可实际请求同源 API，任务状态和事件继续刷新。远端断网时暂停写入，结果未知时需先核对后再试 | [请求层](../frontend/src/api.ts)、[事件和任务轮询](../frontend/src/hooks.ts) |
| 小屏和长题干 | 窄舞台切换可读讲义，保留翻页、朗读、来源与目录。按段落和语句分页，长文本保留原文，跨页判断题可看完整题干。单个超长无分隔文本仍会分段 | [课件转换](../frontend/src/openmaic.ts)、[播放器](../frontend/src/components/MaicLessonPlayer.tsx) |

### 契约

`GET /api/v1/workspaces/{id}/learning-path` 返回 `workspace-evidence-v2`、路线设置与完整排序。客户端优先读取 `destination` 决定入口，`action` 描述学习任务。到期时间、未满足的直接前置、目标角色和新题可用性由服务端计算。只有主动选章与续学点落库，学习者不能写入分数或掌握度。

`PUT /api/v1/workspaces/{id}/learning-path` 的请求和响应使用同一个 [LearningRouteSettings 定义](../contracts/openapi.json)。课件更新可传 `continuePlanId` 或 `snapshotId`，二者互斥。旧空间在第一次查询返回版本 0，无需回填历史记录。

## 课堂导师的类型核对

本地模型在 G12 的一次回答中对 `Integer` 和 `Number` 的继承关系作出了自相矛盾的解释。[Java 17 的 Integer 定义](https://docs.oracle.com/en/java/javase/17/docs/api/java.base/java/lang/Integer.html)确认了 `Integer` 继承 `Number`。下面可以把列表中的元素读作 `Number`。第三行会被编译器拒绝，因为 `source` 指向的列表实际只能存放 `Double`。上界通配符并不使这个可变列表变为不可变，参见 [Oracle 的通配符指南](https://docs.oracle.com/javase/tutorial/java/generics/wildcardGuidelines.html)。

```java
List<? extends Number> source = new ArrayList<Double>(List.of(1.0));
Number n = source.get(0);
source.add(Integer.valueOf(1));
```

服务端读取导师回答时先核对来源。针对命中课程 M03、明确询问上界并出现特定继承否定语句的模型答复，[规则](../backend/src/main/java/io/typeforge/tutor/UpperBoundGuidance.java)提供对应的课程反例并提示发生了替换。会话复读和新建学习文档取同一结果。原始模型回执与用量保持不变，已经另存的历史文档不会被后台改写。检查覆盖六个标准数字包装类，不会加载模型提供的类，也无法通判任意自然语言。转述错误观点的句子可能触发保守替换，其他错误表述仍可能漏检。

用 `python scripts/verify_bound_examples.py` 对照展示内容，并在 Java 17 下编译六组固定样例。编译器只处理本仓库独立定义的测试代码。配置专用本地模型后可用 `node scripts/verify_mentor_review.mjs http://127.0.0.1:端口` 从浏览器验证模型回答和稿件，不要在生产环境执行。该脚本会创建测试账号和一次模型请求。

## 动工前使用的依据

以下是有范围的抽样。仓库、论文和用户讨论分别用于理解现有能力、提出设计假设和发现失败场景。没有将网页评论或单篇论文直接算作产品验收。

| 审查对象 | 如何影响实现和验证 |
| --- | --- |
| [OpenMAIC 应用](https://app.openmaic.chat/)、[上游发布记录](https://github.com/THU-MAIC/OpenMAIC/releases)、[MAIC 论文](https://arxiv.org/abs/2409.03512) | 查看公开入口，在本机上游课堂导入公共 G12 包，观察翻页、讨论、目录和移动端。沿用官方场景与导出，强化本节内操作和小屏阅读。没有复验上游付费生成，也没有把白板、多人实时语音等未实现的能力计入。 |
| [上游测验持久化讨论](https://github.com/THU-MAIC/OpenMAIC/issues/57)、[完成页及练习状态讨论](https://github.com/THU-MAIC/OpenMAIC/issues/482) | 把离开、重进、结果回流、复习和项目入口列为断点。议题表达需求，不能单独证明具体版本已上线该行为。 |
| [Exercism 概念依赖](https://github.com/exercism/docs/blob/main/building/tracks/concepts.md)、[Moodle Lesson](https://docs.moodle.org/25/en/Lesson_FAQ)、[Open edX 课程内容](https://docs.openedx.org/en/latest/educators/references/course_content_development.html) | 用前置图、条件分支和明确回退替代固定单线前进。另查阅 [Gitee 教学项目](https://gitee.com/explore/instructional?order=latest) 和 [GitLab 记忆卡片项目](https://gitlab.com/explore/projects/topics/flashcards)，仅作为项目发现入口。 |
| [逐步检查学生推理](https://aclanthology.org/2024.emnlp-main.478/)、[高校物理辅导实验](https://www.nature.com/articles/s41598-025-97652-6)、[无约束 AI 辅导的风险研究](https://pubmed.ncbi.nlm.nih.gov/40560616/) | 先问预测、允许不同提示深度、把辅助表现与无提示检验分开。不同学科和人群的效果不可直接外推到本课程。 |
| [提取练习](https://pubmed.ncbi.nlm.nih.gov/16507066/)、[间隔研究](https://pubmed.ncbi.nlm.nih.gov/19076480/)、[示例与练习交替](https://ies.ed.gov/ncee/wwc/PracticeGuide/1)、[编程入门脚手架](https://eric.ed.gov/?id=EJ1510837) | 入口展示已有复习到期时间，答后给出新题、原文或改写代码的分支。没有据此声称某个复习间隔对每个人最优。 |
| [Stack Overflow 的 PECS 问答](https://stackoverflow.com/questions/2723397/what-is-pecs-producer-extends-consumer-super/31634364)、[初学者的泛型困惑](https://www.reddit.com/r/learnjava/comments/1400iy1/)、[Anki 用户反馈](https://forums.ankiweb.net/t/new-cards-arent-appearing/70765) | 排查输入自然语言却进入首章、看过提示又收到同题、新题不足却反复推荐等问题。 |
| [JLS 17 第四章](https://docs.oracle.com/javase/specs/jls/se17/html/jls-4.html)、[通配符](https://dev.java/learn/generics/wildcards/)、[类型擦除](https://dev.java/learn/generics/type-erasure/) | 对照课程 16 个知识点、33 道客观题、16 份课堂示例和 5 份问答判据。保留既有两条订正及发布版本，题目、示例和模型回答不等同于教师正式双审。 |
| [OWASP 对象级授权](https://api-security.owasp.org/editions/2023/en/0xa1-broken-object-level-authorization/)、[OWASP 提示注入防护](https://cheatsheetseries.owasp.org/cheatsheets/LLM_Prompt_Injection_Prevention_Cheat_Sheet.html)、[KaTeX 安全公告](https://github.com/KaTeX/KaTeX/security/advisories/GHSA-238p-pmpm-9mq7)、[fflate 变更](https://github.com/101arrowz/fflate/blob/master/CHANGELOG.md) | 防止跨空间误用引用，缩小默认附件范围，更新前端锁定依赖。当前依赖审计不能证明没有未知漏洞。 |
