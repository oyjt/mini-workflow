import { RunList } from './pages/run-list.tsx'
import { RunDetail } from './pages/run-detail.tsx'
import { WorkflowEditor } from './pages/workflow-editor.tsx'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { App } from './app.tsx'
import { WorkflowList } from './pages/home.tsx'
import './styles/index.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <Routes>
        <Route element={<App />}>
          <Route index element={<WorkflowList />} />
          <Route path="workflows/:id" element={<WorkflowEditor />} />
          <Route path="runs" element={<RunList />} />
          <Route path="runs/:id" element={<RunDetail />} />
        </Route>
      </Routes>
    </BrowserRouter>
  </StrictMode>,
)
