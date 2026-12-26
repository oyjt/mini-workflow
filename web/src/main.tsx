import { RunList } from './pages/run-list.tsx'
import { StrictMode, lazy, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { App } from './app.tsx'
import { Home } from './pages/home.tsx'
import { WorkflowList } from './pages/workflow-list.tsx'
import { Settings } from './pages/settings.tsx'
import './styles/index.css'

const WorkflowEditor = lazy(() =>
  import('./pages/workflow-editor.tsx').then((m) => ({ default: m.WorkflowEditor })),
)
const RunDetail = lazy(() =>
  import('./pages/run-detail.tsx').then((m) => ({ default: m.RunDetail })),
)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Suspense fallback={<div className="p-8 text-sm text-muted-foreground">加载工作区…</div>}>
      <BrowserRouter>
        <Routes>
          <Route element={<App />}>
            <Route index element={<Home />} />
            <Route path="workflows" element={<WorkflowList />} />
            <Route path="settings" element={<Settings />} />
            <Route path="workflows/:id" element={<WorkflowEditor />} />
            <Route path="runs" element={<RunList />} />
            <Route path="runs/:id" element={<RunDetail />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </Suspense>
  </StrictMode>,
)
