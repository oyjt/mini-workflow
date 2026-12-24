import { useEffect } from 'react'
import { useEditorStore } from '../stores/editor-store.ts'
export function useKeyboardShortcuts(save: () => void) {
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const target = e.target
      if (
        target instanceof HTMLElement &&
        (target.matches('input,textarea,select') || target.isContentEditable)
      )
        return
      const s = useEditorStore.getState(),
        mod = e.ctrlKey || e.metaKey,
        key = e.key.toLowerCase()
      if (mod && key === 'z') {
        e.preventDefault()
        if (e.shiftKey) s.redo()
        else s.undo()
      } else if (mod && key === 'y') {
        e.preventDefault()
        s.redo()
      } else if (mod && key === 'c') {
        e.preventDefault()
        s.copy()
      } else if (mod && key === 'v') {
        e.preventDefault()
        s.paste()
      } else if (mod && key === 's') {
        e.preventDefault()
        save()
      } else if (key === 'delete' || key === 'backspace') {
        e.preventDefault()
        s.deleteSelection()
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [save])
}
