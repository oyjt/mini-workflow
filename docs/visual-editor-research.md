# 可视化编辑器源码调研与能力审计

调研日期：2026-12-24。基线 main：`963a3dfbdf01ed1bd63c77111e20f112eaeff22a`，Node 24.24、pnpm 11.25；原有 60 项测试、lint、typecheck、build 全部通过。Core 的定义仅含 id/nodes/edges；节点 kind 为 task/approval，executor 为注册名。SQLite 的节点状态、尝试及事件在同一事务中提交。保留这些语义，不从 UI 重造执行引擎。

## 图编辑及组件

- [xyflow/xyflow 69efc8e](https://github.com/xyflow/xyflow/tree/69efc8ec49fd8521326898377a568ece0870da7b)：React/TypeScript，system 与 React UI 分层。阅读 [ReactFlow 容器](https://github.com/xyflow/xyflow/blob/69efc8ec49fd8521326898377a568ece0870da7b/packages/react/src/container/ReactFlow/index.tsx)、[changes.ts](https://github.com/xyflow/xyflow/blob/69efc8ec49fd8521326898377a568ece0870da7b/packages/react/src/utils/changes.ts)、[useReactFlow](https://github.com/xyflow/xyflow/blob/69efc8ec49fd8521326898377a568ece0870da7b/packages/react/src/hooks/useReactFlow.ts)、[Handle](https://github.com/xyflow/xyflow/blob/69efc8ec49fd8521326898377a568ece0870da7b/packages/react/src/components/Handle/index.tsx)、[ReactFlowProvider](https://github.com/xyflow/xyflow/blob/69efc8ec49fd8521326898377a568ece0870da7b/packages/react/src/components/ReactFlowProvider/index.tsx)、[EdgeUpdateAnchors](https://github.com/xyflow/xyflow/blob/69efc8ec49fd8521326898377a568ece0870da7b/packages/react/src/components/EdgeWrapper/EdgeUpdateAnchors.tsx)。受控 changes 批量更新节点/边，Provider 提供视口和坐标 API，Handle 提供端口，edge anchors 提供重连；采用稳定 nodeTypes、Zustand 单一编辑状态、官方 apply*Changes / addEdge / reconnectEdge、screenToFlowPosition、fitView；isValidConnection 调用 core compileGraph，避免复制环检测。[React Flow API](https://reactflow.dev/api-reference/react-flow)、[Handle](https://reactflow.dev/api-reference/components/handle)、[布局](https://reactflow.dev/learn/layouting/layouting)。历史仅持久化领域属性与位置，不保留 measured/selected/dragging；Dagre 不处理动态子图。
- [shadcn/ui 3f0c4ac](https://github.com/shadcn-ui/ui/tree/3f0c4acdb926c227e3d39f500802815f8de261c3)：React、Tailwind v4、Radix/Base/Aria registry 选项。阅读 [radix/ui 源码](https://github.com/shadcn-ui/ui/tree/3f0c4acdb926c227e3d39f500802815f8de261c3/apps/v4/registry/bases/radix/ui) 中 button/dialog/sheet/tabs/dropdown-menu/resizable/scroll-area/sidebar/command/tooltip.tsx。Button 基于 cva+Slot，Dialog/Sheet 底层 Radix focus trap，Tabs/Dropdown/Tooltip 负责对应键盘交互；Resizable v4 使用 Group/Panel/Separator。Sidebar 的扩展状态适合导航，不必承担图编辑业务。ScrollArea、Form/Command 仅复杂需求时添加，普通表单及搜索使用原生控件。采用 registry 按需安装及 CSS variables + dark class（System 监听 matchMedia），不批量安装或引入 Next.js。[官方 Vite 安装](https://ui.shadcn.com/docs/installation/vite)。
- [AI Elements 3f8282d](https://github.com/vercel/ai-elements/tree/3f8282d135ca36a51120a3400c9ff5e12bc1dc51)：React、shadcn/ui、React Flow、AI SDK UI、Streamdown、Shiki。官方 [组件文档](https://elements.ai-sdk.dev/) 已公告迁移到 shadcn/ui，旧 registry 有弃用风险。源码位于 [packages/elements/src](https://github.com/vercel/ai-elements/tree/3f8282d135ca36a51120a3400c9ff5e12bc1dc51/packages/elements/src)，推荐 CLI/registry 逐组件安装；不把 AI Elements 当作执行框架。

### AI Elements Capability Audit

|候选（源码文件同名 .tsx）|真实 API / 依赖|策略|
|---|---|---|
|Canvas|Canvas 接受 ReactFlowProps，内含 Background、fitView、默认 selection；@xyflow/react|优先复用 registry 源码，必要时轻改泛型及只读配置；若旧 registry 失效直接 ReactFlow|
|Node|Node handles:{target,source}、NodeHeader/Title/Content/Footer；Card + 单个左右 Handle|不直接采用：Condition 两个有 ID 的 sourceHandle、TB/LR 端口、状态徽章需要本地自定义，复用 Card/Handle|
|Edge|Edge.Animated / Edge.Temporary；React Flow path 与 node internals|不直接采用：必须渲染条件标签和真实路由状态；官方 BaseEdge/smooth step 足够|
|Connection|ConnectionLineComponent，自定义 SVG|可直接复用或使用官方默认 preview；不是领域连线|
|Panel|PanelPrimitive 的样式包装|官方 Panel 足够，避免无意义再包|
|Toolbar|NodeToolbar 样式包装|官方 NodeToolbar 或普通 toolbar；编辑器顶栏不跟随节点|
|Message|Message/MessageContent/MessageResponse；UIMessage role、Streamdown+cjk/code/math/mermaid|暂不安装；Mock 的实际产物是 JSON 而非对话消息|
|Conversation|ConversationContent/ScrollButton/Download；use-stick-to-bottom|暂不安装；事件列表非聊天|
|Tool|真实 tool part 状态/输入输出|仅真实 Agent executor 产生工具消息时使用|
|Reasoning|可折叠 reasoning 内容及流状态|暂不安装，不创建虚假 CoT|
|Prompt Input|输入区、Provider、附件/菜单等|普通 Prompt textarea + 变量插入足够|
|Code Block|CodeBlock + Shiki、复制与选择器|第一版 JSON/纯文本 pre；输出真实代码后按需安装|
|Task|Task/TaskTrigger/TaskContent/TaskItem|图节点已有状态，不重复用聊天任务状态|
|Plan|Plan 卡片及 collapsible 组合|第一版规划产物为 JSON，按实际 agent 数据决定|

## 参考工作流产品

- [Tencent/LoopForge 8bea1b5](https://github.com/Tencent/LoopForge/tree/8bea1b54723f2c113caff5ec3aee4d35bade285c)：Go。[internal/engine/workflow_graph.go](https://github.com/Tencent/LoopForge/blob/8bea1b54723f2c113caff5ec3aee4d35bade285c/internal/engine/workflow_graph.go)、[internal/engine/workflow_routing.go](https://github.com/Tencent/LoopForge/blob/8bea1b54723f2c113caff5ec3aee4d35bade285c/internal/engine/workflow_routing.go)、[internal/engine/run_recovery.go](https://github.com/Tencent/LoopForge/blob/8bea1b54723f2c113caff5ec3aee4d35bade285c/internal/engine/run_recovery.go)。运行冻结定义/快照，路由依据标签与记录的 selected edges，恢复与审批不依赖最新模板；借鉴冻结快照及明确分支决策，不引入其 Agent 容器/租约。
- [langgenius/dify e993257](https://github.com/langgenius/dify/tree/e99325792a76bbd1af3ef5acf23378abf510e5c6)：React、React Flow、Zustand、TypeScript/Vite。[web/app/components/workflow/hooks/use-nodes-interactions.ts](https://github.com/langgenius/dify/blob/e99325792a76bbd1af3ef5acf23378abf510e5c6/web/app/components/workflow/hooks/use-nodes-interactions.ts)、[web/app/components/workflow/hooks/use-edges-interactions.ts](https://github.com/langgenius/dify/blob/e99325792a76bbd1af3ef5acf23378abf510e5c6/web/app/components/workflow/hooks/use-edges-interactions.ts)、[web/app/components/workflow/hooks/use-nodes-available-var-list.ts](https://github.com/langgenius/dify/blob/e99325792a76bbd1af3ef5acf23378abf510e5c6/web/app/components/workflow/hooks/use-nodes-available-var-list.ts)。节点/边交互 hook 与协作 store 负责批量删除/同步，变量可用性按上游节点过滤。借鉴上游选择器与属性面板，避免协同编辑、循环/子流程、复杂 draft 同步。
- [n8n-io/n8n 8761c77](https://github.com/n8n-io/n8n/tree/8761c77bcceff50cbb0de88d13b570a4f17c4b2e)：Vue/Pinia/TS/Vite，Node 后端。[packages/frontend/editor-ui/src/app/stores/nodeTypes.store.ts](https://github.com/n8n-io/n8n/blob/8761c77bcceff50cbb0de88d13b570a4f17c4b2e/packages/frontend/editor-ui/src/app/stores/nodeTypes.store.ts)、[packages/frontend/editor-ui/src/app/stores/workflows.store.ts](https://github.com/n8n-io/n8n/blob/8761c77bcceff50cbb0de88d13b570a4f17c4b2e/packages/frontend/editor-ui/src/app/stores/workflows.store.ts)、[packages/frontend/editor-ui/package.json](https://github.com/n8n-io/n8n/blob/8761c77bcceff50cbb0de88d13b570a4f17c4b2e/packages/frontend/editor-ui/package.json)。按 type/version 分组并缓存节点描述及动态配置选项，模板编辑与执行信息分离。仅借鉴注册模型与历史记录，不引入 Vue、数据 worker、凭据系统、插件平台。
- [FlowiseAI/Flowise 9291856](https://github.com/FlowiseAI/Flowise/tree/9291856d1ea4a4ceea9f8fef8ce14f4f6c81e8eb)：React 18、React Flow 11、Vite、Redux、MUI。[packages/ui/src/views/canvas/index.jsx](https://github.com/FlowiseAI/Flowise/blob/9291856d1ea4a4ceea9f8fef8ce14f4f6c81e8eb/packages/ui/src/views/canvas/index.jsx)、[packages/ui/src/views/canvas/CanvasNode.jsx](https://github.com/FlowiseAI/Flowise/blob/9291856d1ea4a4ceea9f8fef8ce14f4f6c81e8eb/packages/ui/src/views/canvas/CanvasNode.jsx)、[packages/ui/src/views/canvas/NodeInputHandler.jsx](https://github.com/FlowiseAI/Flowise/blob/9291856d1ea4a4ceea9f8fef8ce14f4f6c81e8eb/packages/ui/src/views/canvas/NodeInputHandler.jsx)。受控 nodes/edges、nodeTypes、schema 动态生成输入控件，Handle 连接校验。借鉴配置表单和拖拽，不引入旧 React Flow、Redux 或外部 Agent 框架。
- [langflow-ai/langflow b5ba8b0](https://github.com/langflow-ai/langflow/tree/b5ba8b0c219808e92c3d3478fd21886f049a8e8e)：React 19、XYFlow、Zustand、Vite、Python 后端。[src/frontend/src/stores/flowStore.ts](https://github.com/langflow-ai/langflow/blob/b5ba8b0c219808e92c3d3478fd21886f049a8e8e/src/frontend/src/stores/flowStore.ts)、[src/frontend/src/CustomNodes/GenericNode/components/NodeInputField/index.tsx](https://github.com/langflow-ai/langflow/blob/b5ba8b0c219808e92c3d3478fd21886f049a8e8e/src/frontend/src/CustomNodes/GenericNode/components/NodeInputField/index.tsx)、[src/frontend/src/CustomNodes/GenericNode/components/NodeOutputfield/index.tsx](https://github.com/langflow-ai/langflow/blob/b5ba8b0c219808e92c3d3478fd21886f049a8e8e/src/frontend/src/CustomNodes/GenericNode/components/NodeOutputfield/index.tsx)。Store 批量节点/边变更，输入输出端口动态更新 useUpdateNodeInternals；借鉴单一 store 与明确定义端口，不引入运行时动态组件代码或有环图。
- [dagucloud/dagu b8e97b5](https://github.com/dagucloud/dagu/tree/b8e97b583a5dd5de9a5daac1b024a6978ffe1097)：Go、React 19、Tailwind v4。[ui/src/features/dag-runs/components/dag-run-details/DAGRunDetailsContent.tsx](https://github.com/dagucloud/dagu/blob/b8e97b583a5dd5de9a5daac1b024a6978ffe1097/ui/src/features/dag-runs/components/dag-run-details/DAGRunDetailsContent.tsx)、[ui/src/features/dag-runs/components/common/RunStatusChip.tsx](https://github.com/dagucloud/dagu/blob/b8e97b583a5dd5de9a5daac1b024a6978ffe1097/ui/src/features/dag-runs/components/common/RunStatusChip.tsx)、[internal/runtime/runner.go](https://github.com/dagucloud/dagu/blob/b8e97b583a5dd5de9a5daac1b024a6978ffe1097/internal/runtime/runner.go)。运行详情与状态标签拆分，runner 处理等待人工审核；借鉴真实运行状态、操作与历史输出展示，不复制 scheduler、集群、调度平台。

## npm 已核验版本与 peer

- @dagrejs/dagre 3.1.5；peer: {}。
- @hono/node-server 2.2.0；peer: {"hono": "^4 || ^5.0.0-0"}。
- @playwright/test 1.66.1；peer: {}。
- @tailwindcss/vite 4.3.5；peer: {"vite": "^5.2.0 || ^6 || ^7 || ^8"}。
- @types/react-dom 19.3.0；peer: {"@types/react": "^19.3.0"}。
- @types/react 19.3.4；peer: {}。
- @vitejs/plugin-react 6.4.0；peer: {"vite": "^8.0.0", "oxc-transform-react": ">=0.152.0 <0.165.0", "@rolldown/plugin-babel": "^0.1.7 || ^0.2.0 || ^0.3.0", "babel-plugin-react-compiler": "^1.0.0"}。
- @xyflow/react 13.1.0；peer: {"react": ">=18", "react-dom": ">=18", "@types/react": ">=18", "@types/react-dom": ">=18"}。
- class-variance-authority 0.7.1；peer: {}。
- clsx 2.1.1；peer: {}。
- hono 5.0.5；peer: {}。
- lucide-react 1.96.0；peer: {"react": "^16.5.1 || ^17.0.0 || ^18.0.0 || ^19.0.0", "@types/react": "*"}。
- radix-ui 1.9.1；peer: {"react": "^16.8 || ^17.0 || ^18.0 || ^19.0 || ^19.0.0-rc", "react-dom": "^16.8 || ^17.0 || ^18.0 || ^19.0 || ^19.0.0-rc", "@types/react": "*", "@types/react-dom": "*"}。
- react-dom 19.3.1；peer: {"react": "^19.3.1"}。
- react-resizable-panels 4.28.1；peer: {"react": "^18.0.0 || ^19.0.0", "react-dom": "^18.0.0 || ^19.0.0", "@types/react": "^18.2.6 || ^19.0.0"}。
- react-router-dom 7.18.8；peer: {"react": ">=18", "react-dom": ">=18"}。
- react 19.3.1；peer: {}。
- shadcn 4.24.1；peer: {}。
- tailwind-merge 3.7.3；peer: {}。
- tailwindcss 4.3.5；peer: {}。
- vite 8.4.6；peer: {"tsx": "^4.8.1", "jiti": ">=1.21.0", "less": "^4.0.0", "sass": "^1.70.0", "yaml": "^2.4.2", "stylus": ">=0.54.8", "terser": "^5.16.0", "esbuild": "^0.27.0 || ^0.28.0", "sugarss": "^5.0.0", "@types/node": "^20.19.0 || >=22.12.0", "sass-embedded": "^1.70.0", "@vitejs/devtools": "^0.7.1 || ^0.8.0 || ^0.9.0"}。
- zustand 5.1.1；peer: {"immer": ">=9.0.6", "react": ">=18.0.0", "@types/react": ">=18.0.0", "use-sync-external-store": ">=1.2.0"}。

React 19.3.1 与 XYFlow 13.1.0、Router 7、Zustand 5 均有兼容 peer；Vite 8.4.6、React plugin 6.4 与 Tailwind plugin 4.3.5 配套，Node 24 满足 engines。正式锁定以实际安装和编译验收为准。仅按需 registry、无 Vue/Monorepo。

Phase 1 实际验证：官方 shadcn JSON registry `https://ui.shadcn.com/r/styles/new-york-v4/button.json` 成功读取 Button 源码，只调整本地 cn import（保留 MIT 许可来源）。AI Elements 旧域名 `https://elements.ai-sdk.dev/r/canvas.json` 返回 404；结合官方迁移公告，优先尝试新 registry，若不兼容则采用原生 React Flow，而不是维护已弃用包装。

Phase 2 兼容性补充：旧 AI Elements 正确的 registry 路径是 `https://elements.ai-sdk.dev/api/registry/canvas.json`，已实际 200 并读取源码；新 shadcn 候选 canvas 路径 404，故直接复用 Canvas 源码并泛型化、调整背景（MIT）。安装的 XYFlow 13.1 已将旧 `applyNodeChanges` / `applyEdgeChanges` 公共导出替换为 `NodeChangeset.applyTo` / `EdgeChangeset.applyTo`；以已安装包 `src/hooks/useNodesEdgesState.ts` 和 `@xyflow/system/src/changes/index.ts` 为准，不降级、不依赖内部 store。节点采用真实 Handle，自定义分支端口。
