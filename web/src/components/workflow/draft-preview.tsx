import type { ParsedDocument } from '../../../../studio/document.ts'
import { ReactFlowProvider, WorkflowCanvas } from './workflow-canvas.tsx'
import { toFlow } from '../../lib/adapter.ts'
/** 仅当打开模板/生成预览时加载画布及图库，列表页保持原来的轻量入口。 */
export default function DraftPreview({ document }: { document: ParsedDocument }) {
  return (
    <ReactFlowProvider>
      <WorkflowCanvas readonly flow={toFlow(document)} />
    </ReactFlowProvider>
  )
}
