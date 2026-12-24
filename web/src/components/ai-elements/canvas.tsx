import type { ReactFlowProps, Node, Edge } from '@xyflow/react'
import { Background, ReactFlow } from '@xyflow/react'
import type { ReactNode } from 'react'

import '@xyflow/react/dist/style.css'

type CanvasProps<N extends Node, E extends Edge> = ReactFlowProps<N, E> & {
  children?: ReactNode
}

const deleteKeyCode = ['Backspace', 'Delete']

export const Canvas = <N extends Node, E extends Edge>({
  children,
  ...props
}: CanvasProps<N, E>) => (
  <ReactFlow<N, E>
    deleteKeyCode={deleteKeyCode}
    fitView
    panOnDrag={false}
    panOnScroll
    selectionOnDrag={true}
    zoomOnDoubleClick={false}
    {...props}
  >
    <Background gap={20} size={1} color="var(--border)" bgColor="var(--background)" />
    {children}
  </ReactFlow>
)
