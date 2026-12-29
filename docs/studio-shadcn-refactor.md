# Studio shadcn/ui 统一改造

## 基线与选型

基线 main：`66575177154510470ff5fb027d5af36d70597997`。独立开发分支 `refactor/shadcn-studio`。基线只使用两个 shadcn 本地组件（Button、Dialog），其余基础控件分散在属性面板、运行列表、执行详情、生成/运行表单等。基线 Node 22.23.2 的 `pnpm check` 通过（34 文件、168 测试），真实 Chromium 21/21（58.1 秒）。

官方 registry JSON 端点在执行环境连接超时；直接从 [shadcn-ui/ui 官方仓库固定提交](https://github.com/shadcn-ui/ui/tree/00d00f6a6c64c5854dcfa5be1351d9f00c57383c/apps/v4/registry/new-york-v4/ui) 获取与现有 `components.json` 匹配的 New York v4 / Radix 组件。保留 [MIT](https://github.com/shadcn-ui/ui/blob/00d00f6a6c64c5854dcfa5be1351d9f00c57383c/LICENSE.md) 许可（本地 `web/src/components/ui/LICENSE.shadcn.md`）。相对 import、现有 Tailwind CSS v4 tokens、中文和必要焦点/尺寸适配，不引入外部全量 UI 样式包。不增加依赖、CLI、包或锁文件变更。

| 实际复用 | 位置 |
| --- | --- |
| Input / Textarea / NativeSelect / Checkbox | 首页任务输入、生成/运行弹窗、工作流列表搜索、属性配置、节点模型/权限、运行筛选与人工反馈 |
| Tabs / Collapsible | 编辑/运行记录、节点属性、输入方式、运行视图、输出格式、JSON/证据与执行事件 |
| Table / Badge | 运行记录、结构化数据，语义状态、工作流名称、设置配置状态 |
| DropdownMenu | 运行操作、编辑器更多操作，支持键盘导航及 Escape |
| AlertDialog / Card | 运行/工作流删除确认（取消优先获得焦点）、设置卡片 |
| 原有 Button / Dialog | 统一交互颜色、中文关闭、Popover 背景 |

使用 NativeSelect 而非自制 Select，保留真实 select 表单事件和原有值域；使用 Radix Checkbox、Tabs、DropdownMenu、Collapsible、AlertDialog 原生可访问行为。标签页支持方向键移动焦点和 Enter/Space 确认，避免仅移动键盘焦点时切换属性并丢失草稿。折叠的属性 JSON 保持挂载而不可见，保留尚未提交的草稿；日志/证据可按需展开。删除仍需显式确认并经过原服务端安全预检/原子事务；异步操作完成前不会因 UI 自动关闭而重复提交。

保留定制 React Flow 业务节点、端口、连线、画布与时间线业务布局；不为简单业务卡片增建复杂组件。隐藏的 JSON 文件选择器和 Markdown 的原生 table 仍是最合适的语义 HTML，不为追求组件数量包装它们。

## 视觉规范

| Token | 浅色 | 深色 |
| --- | --- | --- |
| Background | #F8F9FB | #15171C |
| Sidebar | #F1F3F7 | #1B1F28 |
| Card | #FFFFFF | #20242C |
| Popover | #FFFFFF | #242832 |
| Foreground | #252B36 | #E8ECF3 |
| Brand（Logo） | Tailwind violet-600（OKLCH 54.1% 0.281 293.009） | Tailwind violet-400（OKLCH 70.2% 0.183 293.541） |
| Primary | #293344 | #E1E7F0 |
| Ring | #8B80E8 | #9F96EF |
| Accent | #EEECF6 | #353044 |
| Border | #DCE1E9 | #363E4C |
| Input | #CFD6E1 | #4B5565 |

保持已确认四页面视觉和布局，不重做信息架构。统一 8–9 高度的基础输入、低饱和蓝灰描边、圆角和轻阴影，紫用于品牌 Logo、焦点、选中与淡紫灰交互背景，不参与成功/失败/等待审批等业务状态；成功绿色、失败红色、审批琥珀色、运行蓝色，深色提供相应可读文本。保留浅色、深色、跟随系统、移动导航及编辑器按需开启节点/属性面板。

## 改造边界及验收

仅修改 Web 展示层、E2E 和中文文档。不修改 DAG、节点执行、SQLite、Tavily、Agent、Verify/Rework、审批规则、HTTP 协议及运行快照。保持原有导入导出、任务生成/保存、画布拖拽连线、审批、取消、恢复、返工和真实数据。

实际 E2E 使用本地模型/联网协议 fixture，未调用付费模型。新增一项真实 Chromium 验收：表单组件 data-slot、键盘标签页、菜单 Escape 焦点恢复、删除焦点及取消不删除、明暗色 token，桌面/移动端加载真实页面后截图和检查页面宽度。原有 21 项浏览器场景全部保留，测试仅因真实 ARIA 角色升级更新定位。真实 `pnpm dev` 与 `pnpm start` 独立临时 SQLite、无模型/密钥，验证首屏、编辑保存刷新及设置，pageerror=[]。生产启动和浏览器 fixture 不使用用户真实数据。

仍保留既有 Vite chunk >500 kB / React 编译器指令及 SQLite 实验性提示；本轮不扩范围优化打包结构，也不声称辅助技术（实际屏幕阅读器、iOS 真机）全量审计。最终实际检查、截图与 PR CI 以该 PR 验收证据为准。

实际验收：Node.js 22.23.2，`pnpm check`（Lint、格式、TypeScript、34 个文件/168 项 Vitest、生产构建）全部通过；真实 Chromium E2E 22/22 通过，约 1.1 分钟。真实命令 `pnpm dev` 和 `pnpm start` 均通过独立临时库编辑保存刷新，未配置模型。（关闭测试服务是故意终止，不是启动故障。）移动 390×844 的首页、工作流列表/编辑器、运行记录/详情及设置，浅/深色均等到真实业务内容可见后截图；页面根宽不超视口，宽表格保留内部横向滚动。首屏 JS gzip 182.69→187.41 kB（+4.72 kB）；CSS gzip 8.87→11.32 kB（+2.45 kB），无新增运行时依赖。

品牌色回归修复：合并 PR #20 时将共享侧栏/移动导航 GitBranch 图标由 `text-violet-600 dark:text-violet-400` 改成了 `text-primary`，Logo 因而随深蓝灰主色变色。独立语义 Token `brand` 恢复原有浅/深紫色，其余主按钮、状态色、焦点 Ring 与布局不变。沿用既有真实浏览器主题验收，检查桌面及移动端六页面 Logo 的 SVG 实际 color/stroke、Primary、Ring。

品牌修复验证（Node 22.23.2）：`pnpm check` 全通过（168 项 Vitest）；现有 shadcn Studio Playwright 场景通过，桌面/移动六页面浅、深主题均核对 Logo 的实际 SVG color/stroke。真实 `pnpm dev` 和 `pnpm start` 均在 1440px / 390px 实际浏览器验证原 violet-600 与 violet-400，pageerror=[]，未启用模型。Primary 与 Ring 保持现有值。
