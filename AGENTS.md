# 开发约定

- 单包 TypeScript / Node.js >=22.18.0 / pnpm，使用原生 SQLite 和标准库，保持简单。Node 22.23.2 为本地兼容测试版本；生产使用当前安全修复版（22.x >=22.24.0），不得增加兼容层或 SQLite 驱动。
- TDD：先写验收测试，再实现；每阶段 lint、typecheck、test、build 后提交。
- 中文 README、架构、调研及必要注释；英文标识符，严格类型，禁止 any。
- DAG 图算法与状态判断纯函数；执行器不得混入存储/调度。
- 条件仅可序列化规则；严禁 eval、动态执行表达式。
- 真实进程中断恢复需要子进程测试；非幂等未知副作用禁止自动重放。
- 不修改 agent-workbench、mini-agent 或其他仓库。
