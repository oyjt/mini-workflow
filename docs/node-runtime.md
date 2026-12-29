# Node.js / SQLite 运行时兼容性

- 最低**功能兼容版本** Node.js 22.18.0；`.nvmrc` 按约定固定 22.23.2（本地开发兼容测试）。
- 22.13.0 的原生 `node:sqlite` 已可用，但默认不能直接运行本项目的 ESM TypeScript 入口（`ERR_UNKNOWN_FILE_EXTENSION`）。22.18.0 起原生类型剥离默认启用；保留现有运行方式，不额外引入编译包装器、Polyfill 或 SQLite 驱动。
- 功能兼容不等于安全推荐。22.13.0 / 22.18.0 / 22.23.2 是历史版本；不得作为生产部署推荐。22.x 至少使用 22.24.0（以及后续安全更新），24.x 至少 24.24.0，26.x 至少 26.15.1。请及时跟进 Node.js 官方安全更新。

## 引擎版本

以下为实际 Node 二进制输出的 `process.versions.sqlite`，并通过原生 SQLite 内存数据库执行建表、BEGIN IMMEDIATE、插入、COMMIT、查询。

| Node.js | SQLite | 用途 |
| --- | --- | --- |
| 22.13.0 | 3.47.2 | 历史候选；原生 TS 入口不支持 |
| 22.18.0 | 3.50.2 | 最低功能兼容 |
| 22.23.2 | 3.51.3 | 本地开发兼容性 |
| 22.24.0 | 3.54.1 | 22.x 安全修复基线 |
| 24.24.0 | 3.54.1 | 24.x 安全修复基线 |
| 26.15.1 | 3.54.1 | 26.x 安全修复基线 |

SQLite 引擎由 Node.js 自身提供，并非 npm 依赖。旧引擎缺少后续 CVE 修复（SQLite 3.49.1、3.50.2/3、3.53.2、3.54.0 等），不能仅因 API 正常就视为安全。现有存储使用 DatabaseSync、exec、prepare、run/get/all、close，保留事务、WAL 与故障恢复测试；没有依赖较新 SQLite 专有 API。

## 依赖与验证

- `@types/node` 由 24.19.5 调整至 ^22.0.0；实际锁定版本见 pnpm-lock.yaml。保持 AI SDK v7（ai 7.1.20）及其他运行时依赖版本。
- 锁文件中的直接/间接依赖 Node engines 均满足候选 22.13.0：AI SDK >=22；Vite/rolldown >=22.12.0（部分 WASM 可选依赖 >=22.13.0）；pnpm 11.25.0 >=22.13.0。提高功能最低版本是直接运行 TS 入口和子进程的必要条件，而非盲目调整依赖。
- 现行 v1 稳定化 CI 精简为 22.18.0（最低功能兼容）和 24.x（LTS），22.x 不重复跑补丁矩阵，均执行冻结锁安装、SQLite 版本检测、lint/typecheck/test/build。真实浏览器 E2E 仅在 24.x 执行，避免重复下载浏览器与执行相同页面测试。22.23.2 仍用于本地兼容开发；22.13.0 不支持结论已验证，无需重复探针；26.x 按发版或需要手动验证。

参考：[Node 原生 TypeScript](https://nodejs.org/api/typescript.html) · [Node 22.13.0](https://nodejs.org/en/blog/release/v22.13.0) · [Node 22.18.0](https://nodejs.org/en/blog/release/v22.18.0) · [SQLite CVE](https://sqlite.org/cves.html) · [Node 2026 年 12 月安全更新](https://nodejs.org/en/blog/vulnerability/december-2026-security-releases)。

## 本地完整验收（2026-12-25）

实际 Node.js 22.18.0、22.23.2、22.24.0、24.24.0、26.15.1 五个精确版本均通过冻结锁安装、`pnpm check`（19 个文件、85 项测试）、顺序示例与 Chromium 158 的 3 项真实浏览器测试。22.23.2 本地资源竞争时旧测试的 900ms 慢任务在浏览器导航结束前完成，导致暂停按钮消失；仅将 E2E 测试数据延迟改为 5000ms，并显式断言运行状态，原有暂停/恢复/取消等断言全部保留，重跑 3/3 通过。产品代码不变。此为历史验证记录，现行 CI 策略见上文。

依赖检查使用 YAML 解析锁文件 `packages` 并按 SemVer 检查每条 `engines.node`：共 284 个包记录，其中 158 个声明 Node 范围，其余 126 个未声明；对 22.13.0、22.18.0、22.23.2、22.24.0、24.24.0、26.15.1 的所有显式版本范围均兼容（包括可选平台依赖）。
