# 2026-12-04 发布前本地补充验收

本轮先同步 GitHub，再整合本地 OpenMAIC 学习体验，所有实现检查通过后才推送 main。同步时远端只有 main，基线为 `e234dbdccd3a6274214e3057fa3773576511f157`。本地旧 stash 与完整备份单独保留，没有用清理分支代替保存未提交内容。

最终应用包为 `backend/target/typeforge-backend-0.6.0-SNAPSHOT.jar`，SHA-256 为 `72b3e2c9eab204b373919acf624f9ba9b10109b29534a7623abfd1f63ab78329`。506 项 Java 测试、84 项前端测试、契约、真实 MySQL、HTTP 重启、DOM 与 25 组 Chromium 检查的源码绑定汇总见 [runtime-review.md](../runtime-review.md) 和 [runtime-check-results.json](../runtime-check-results.json)。本目录保留额外门禁的实际原始回执副本。

| 检查 | 本地实测 | 回执 |
|---|---|---|
| 实际 Docker 隔离执行 | 从当前 Dockerfile 重建 Java 17/Python 3 镜像，33 项通过，任务容器零残留 | [compiler-docker.json](compiler-docker.json) |
| 真实浏览器执行程序 | Java、类型警告 Java、Python 三项成功；对比运行、恢复草稿、从回执打开导师草稿，以及反例修正后运行成功 | [program-runtime.json](program-runtime.json) |
| 真实本地 CPU 模型 | 固定 Qwen3-0.6B-Q8_0 权重，篮球与天文两名合成学生，实际完成 planner/expert/review 与课件发布来源核对 | [live-classroom.json](live-classroom.json) |

程序浏览器门禁第一次启动时，验证容器缺少 Buildx，旧构建器导致镜像构建超出启动期限。补齐验证环境并完成镜像构建后，使用未改变的最终 JAR 重跑成功；未放宽超时或检查。失败日志和成功重跑日志保留在本地 `.work/main-sync-20261204/`，失败没有改写为成功。

Docker 回执对应独立容器测试时实际观察的不可变 image ID；程序门禁再次按同一 Dockerfile 构建，BuildKit 生成的镜像元数据摘要可能不同。两次均使用实际非 root、无网络、只读系统及受限资源的工作容器。

可重跑的额外命令：

```sh
docker build -t typeforge-compiler:jdk17 workers/compiler
python workers/compiler/verify_docker.py --image typeforge-compiler:jdk17 --report .work/compiler-docker-verification.json
node frontend/tests/program-runtime.mjs backend/target/typeforge-backend-0.6.0-SNAPSHOT.jar
# 模型与推理引擎的固定下载地址、SHA-256 和完整命令见 .github/workflows/baseline.yml。
```

这些结果证明本轮已执行的范围。外部付费模型账单、完整课程人工审核、生成式媒体、生产部署、负载和备份恢复仍需各自验收。推送的准确提交另由 GitHub Actions 复验，本地回执不冒充远端 CI 结果。
