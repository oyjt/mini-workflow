import { validateDocument } from '../../../studio/document.ts'
import type { WorkflowDocument } from '../../../studio/document.ts'
export function newWorkflowId() {
  return 'w' + crypto.randomUUID().replaceAll('-', '')
}
export function copyDocument(doc: WorkflowDocument, name = doc.name + ' 副本'): WorkflowDocument {
  return {
    ...structuredClone(doc),
    name,
    version: 0,
    definition: { ...structuredClone(doc.definition), id: newWorkflowId() },
  }
}
export async function importDocument(file: File): Promise<WorkflowDocument> {
  if (file.size > 2 * 1024 * 1024) throw Error('文件超过 2MB')
  const doc = validateDocument(JSON.parse(await file.text()))
  return copyDocument(doc, doc.name)
}
export function exportDocument(doc: WorkflowDocument) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(doc, null, 2)], { type: 'application/json' }),
  )
  const a = document.createElement('a')
  a.href = url
  a.download = doc.definition.id + '.json'
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
