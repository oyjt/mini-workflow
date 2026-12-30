# Studio shadcn/ui 统一改造

## 基线与选型

基线 main：`66575177154510470ff5fb027d5af36d70597997`。独立开发分支 `refactor/shadcn-studio`。基线只使用两个 shadcn 本地组件（Button、Dialog），其余基础控件分散在属性面板、运行列表、执行详情、生成/运行表单等。基线 Node 22.23.2 的 `pnpm check` 通过（34 文件、168 测试），真实 Chromium 21/21（58.1 秒）。

官方 registry JSON 端点在执行环境连接超时；直接从 [shadcn-ui/ui 官方仓库固定提交](https://github.com/shadcn-ui/ui/tree/00d00f6a6c64c5854dcfa5be1351d9f00c57383c/apps/v4/registry/new-york-v4/ui) 获取与现有 `components.json` 匹配的 New York v4 / Radix 组件。保留 [MIT](https://github.com/shadcn-ui/ui/blob/00d00f6a6c64c5854dcfa5be1351d9f00c57383c/LICENSE.md) 许可（本地 `web/src/components/ui/LICENSE.shadcn.md`）。相对 import、现有 Tailwind CSS v4 tokens、中文和必要焦点/尺寸适配，不引入外部全量 UI 样式包。不增加依赖、CLI、包或锁文件变更。

| 实际复用 | 位置 |
| --- | --- |
| Input / Textarea / Select / Checkbox | 首页任务输入、生成/运行弹窗、工作流列表搜索、属性配置、节点模型/权限、运行筛选与人工反馈 |
| Tabs / Collapsible | 编辑/运行记录、节点属性、输入方式、运行视图、输出格式、JSON/证据与执行事件 |
| Table / Badge | 运行记录、结构化数据，语义状态、工作流名称、设置配置状态 |
| DropdownMenu | 运行操作、编辑器更多操作，支持键盘导航及 Escape |
| AlertDialog / Card | 运行/工作流删除确认（取消优先获得焦点）、设置卡片 |
| 原有 Button / Dialog | 统一交互颜色、中文关闭、Popover 背景 |

V2 已改用官方 Radix Select（同一固定 registry 提交），统一 SelectField 的值变化接口及空值映射，不自制下拉，也不改变业务值域；使用 Radix Checkbox、Tabs、DropdownMenu、Collapsible、AlertDialog 原生可访问行为。标签页支持方向键移动焦点和 Enter/Space 确认，避免仅移动键盘焦点时切换属性并丢失草稿。折叠的属性 JSON 保持挂载而不可见，保留尚未提交的草稿；日志/证据可按需展开。删除仍需显式确认并经过原服务端安全预检/原子事务；异步操作完成前不会因 UI 自动关闭而重复提交。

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
| Primary | #7C3AED | #A78BFA |
| Primary foreground | #FFFFFF | #211638 |
| Ring | #8B80E8 | #9F96EF |
| Accent | #EEECF6 | #353044 |
| Border | #DCE1E9 | #363E4C |
| Input | #CFD6E1 | #4B5565 |

保持已确认四页面视觉和布局，不重做信息架构。统一 8–9 高度的基础输入、低饱和蓝灰描边、圆角和轻阴影，紫用于品牌 Logo、主要操作、焦点、选中与淡紫灰交互背景，不参与成功/失败/等待审批等业务状态；成功绿色、失败红色、审批琥珀色、运行蓝色，深色提供相应可读文本。保留浅色、深色、跟随系统、移动导航及编辑器按需开启节点/属性面板。

## 改造边界及验收

仅修改 Web 展示层、E2E 和中文文档。不修改 DAG、节点执行、SQLite、Tavily、Agent、Verify/Rework、审批规则、HTTP 协议及运行快照。保持原有导入导出、任务生成/保存、画布拖拽连线、审批、取消、恢复、返工和真实数据。

实际 E2E 使用本地模型/联网协议 fixture，未调用付费模型。新增一项真实 Chromium 验收：表单组件 data-slot、键盘标签页、菜单 Escape 焦点恢复、删除焦点及取消不删除、明暗色 token，桌面/移动端加载真实页面后截图和检查页面宽度。原有 21 项浏览器场景全部保留，测试仅因真实 ARIA 角色升级更新定位。真实 `pnpm dev` 与 `pnpm start` 独立临时 SQLite、无模型/密钥，验证首屏、编辑保存刷新及设置，pageerror=[]。生产启动和浏览器 fixture 不使用用户真实数据。

仍保留既有 Vite chunk >500 kB / React 编译器指令及 SQLite 实验性提示；本轮不扩范围优化打包结构，也不声称辅助技术（实际屏幕阅读器、iOS 真机）全量审计。最终实际检查、截图与 PR CI 以该 PR 验收证据为准。

实际验收：Node.js 22.23.2，`pnpm check`（Lint、格式、TypeScript、34 个文件/168 项 Vitest、生产构建）全部通过；真实 Chromium E2E 22/22 通过，约 1.1 分钟。真实命令 `pnpm dev` 和 `pnpm start` 均通过独立临时库编辑保存刷新，未配置模型。（关闭测试服务是故意终止，不是启动故障。）移动 390×844 的首页、工作流列表/编辑器、运行记录/详情及设置，浅/深色均等到真实业务内容可见后截图；页面根宽不超视口，宽表格保留内部横向滚动。首屏 JS gzip 182.69→187.41 kB（+4.72 kB）；CSS gzip 8.87→11.32 kB（+2.45 kB），无新增运行时依赖。

品牌色回归修复：合并 PR #20 时将共享侧栏/移动导航 GitBranch 图标由 `text-violet-600 dark:text-violet-400` 改成了 `text-primary`，Logo 因而随深蓝灰主色变色。独立语义 Token `brand` 恢复原有浅/深紫色，其余主按钮、状态色、焦点 Ring 与布局不变。沿用既有真实浏览器主题验收，检查桌面及移动端六页面 Logo 的 SVG 实际 color/stroke、Primary、Ring。

品牌修复验证（Node 22.23.2）：`pnpm check` 全通过（168 项 Vitest）；现有 shadcn Studio Playwright 场景通过，桌面/移动六页面浅、深主题均核对 Logo 的实际 SVG color/stroke。真实 `pnpm dev` 和 `pnpm start` 均在 1440px / 390px 实际浏览器验证原 violet-600 与 violet-400，pageerror=[]，未启用模型。Primary 与 Ring 保持现有值。


## 已确认 V2 紫色主视觉

基于 main `39a5e2cec96319f34ed0a26dcf2aae18779e8ac9`，按用户确认的第二版实际 Studio 原型实施。官方 [Select 源码](https://github.com/shadcn-ui/ui/blob/00d00f6a6c64c5854dcfa5be1351d9f00c57383c/apps/v4/registry/new-york-v4/ui/select.tsx) 沿用 MIT 许可与 New York v4。浅/深主按钮文字对比度分别为 5.70:1、6.24:1，满足普通文字 AA；品牌标识与业务状态色不变。一级生成、保存/运行、确认执行采用实心紫色；重复的卡片运行使用淡紫，次要按钮保持中性。我的工作流保留版本、最近状态、节点与连线数；分类图标仅用于展示，不改变执行类型；编辑图标和操作更多菜单明确区分。运行记录表格行直接显示眼睛图标与「查看」，更多菜单只保留重新运行、复制工作流、删除；移动端操作列固定，表格其余列可横向滚动。所有确认对话框复用现有安全接口，数据来自真实服务端，未引入原型演示数据或标识。设置页保持只读。

V2 实际验收：Node.js 22.23.2，`pnpm check`（Lint、格式、类型检查、34 文件 169 项测试、构建）全通过，22 项真实 Chromium E2E 全通过；其中真实 Radix Select、运行记录查看眼睛图标与三项更多、工作流编辑铅笔图标、六类卡片、明暗和移动宽度均在实际浏览器中验证。独立临时 SQLite、空模型/联网密钥的 `pnpm dev` 和 `pnpm start` 均验证首屏、选择操作、真实保存刷新、设置、移动深色，pageerror=[]。模型/联网场景沿用本地协议 fixture，不调用付费服务或用户数据库。首屏 JS gzip 193.84 kB、CSS gzip 11.82 kB；官方 Select 复用现有 Radix 依赖，未修改依赖清单与锁文件。

## 运行筛选与 Sidebar 进一步统一

基于 main `72a5095ea06a200b38ee887eac18b69d6adff6e1` 审查后增量处理。保持 V2 紫色品牌、主色、页面布局与所有运行操作，不变更 DAG、SQLite、Tavily、API 以及权限/恢复约束。

| 审查发现 | 实际调整 |
| --- | --- |
| 运行记录虽然有 shadcn Input，日期仍是两个原生 date 输入 | 官方 Calendar + Popover，中文日期范围，支持今天、近 7/30 天、自定义起止、清除与确认；应用日期只更新查询草稿，显式查询按浏览器本地起止整天（包含结束日期）提交，禁止未来日期 |
| 搜索占用整行剩余空间，缺少统一重置 | 官方 InputGroup + 搜索图标，独立查询 Card，按已确认横向标签 V2 响应式布局；填写草稿不自动请求，查询或 Enter 应用条件，重置清空所有条件、查询第一页，翻页与刷新仍用已应用条件；跨页删除选择独立保留 |
| 自建侧栏、移动横向导航 | 官方 SidebarProvider、Sidebar、SidebarMenuButton、SidebarTrigger 和 Sheet，保留 208px 品牌侧栏，桌面可折叠为图标并显示 Tooltip，移动为可关闭抽屉；ESC 恢复焦点，路由切换关闭，保留版本及主题 |
| 画布连线上自建弹出层，Skills 小按钮自定义 | 复用官方 DropdownMenu 和 Button，保留编辑、删除、选择、拖拽逻辑 |
| 工作流列表搜索和错误提示样式可复用 | 复用 InputGroup、Alert；保持其他筛选及卡片布局 |

组件源均沿用固定 [New York v4 Radix registry](https://github.com/shadcn-ui/ui/tree/00d00f6a6c64c5854dcfa5be1351d9f00c57383c/apps/v4/registry/new-york-v4/ui)，MIT 许可不变。Calendar、Popover、Sidebar、Sheet、Tooltip、InputGroup、Alert 直接复用所需源码；Sidebar 去掉未用的菜单层级、骨架、rail 及无意义持久化写入，适配中文、实际移动触发器和现有主题。Calendar 新增唯一直接依赖 `react-day-picker@9.14.0`（该固定注册表源码所对应的 v9 API），日期格式和本地日界使用原生 Date/Intl；其余组件复用已安装的 Radix、Tailwind、Lucide。未批量添加组件。

React Flow 本身、节点/时间线业务布局、真正的文件输入、Markdown 语义标签以及基于已有 Button 的服务端分页不应为追求组件数量而重写。没有引入新图编辑器、TanStack Table、全量 shadcn 组件包或第二套状态管理。所有已有权限、谱系删除预检与事务逻辑保留。


### 已确认横向标签查询 V2

基于 PR #28 的 `0c49477d2057fa2fa9f3db1ae391b3baf08a9216` 增量实施。借鉴 [Ant Design Pro QueryFilter](https://procomponents.ant.design/components/query-filter/) 与 [ProTable](https://procomponents.ant.design/components/table/) 的查询 / 列表结构，但完全复用现有 shadcn/ui、Radix、Tailwind；未引入 Ant Design、新依赖或原型演示数据。

- 查询 Card 和表格 Card 独立。内容宽度足够时四个标签与控件、常驻重置（描边）和查询（紫色）一行；窄桌面前三个字段一行、日期与按钮次行；移动端标签在控件上方，工作流和状态两列。容器查询适应可折叠侧栏，完整日期范围优先，不压缩输入。
- 正常填写/选择和应用日期均只更新草稿；查询、Enter 以原 API 应用组合条件并查询第一页；重复查询重新请求；重置始终可用，清空并查询第一页；刷新、分页及每页条数使用已提交条件。请求取消机制保留，避免过期结果覆盖。
- 运行列表标题/查询结果数量、已选条数、批量删除、刷新工具集中在卡片顶部，分页在底部；窄表格操作列固定，内部水平滚动。仍保留实际记录、查看、重新运行、复制、状态限制、完整谱系预检及原子删除。重置不擅自取消跨页勾选。

浏览器验收使用隔离 SQLite、真实服务端 summary API，模型/联网协议 fixture；验证组合草稿无请求、日期本地整天、查询/Enter、重复查询、刷新/翻页使用已应用条件、重置与跨页选择保护，以及桌面/窄屏/移动明暗。未调用付费模型或用户实际数据。

### 运行详情视图指示线修复

运行详情的时间线、DAG 流程与运行结果使用同一组 line Tabs。原官方横向指示线位于触发器底部外侧（`bottom: -5px`），在紧贴内容区的 DAG 层被画布遮挡。已选状态、焦点和执行数据本身正常。仅将此组指示线移至按钮内侧底部，保持现有紫色及 2px 线宽，其他 Tabs 不变。真实 Chromium 回归同时检查选中状态、方向键/Enter 手动激活及截图中的实际像素与主题颜色一致；覆盖桌面、移动端、浅色和深色。
