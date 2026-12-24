import { WorkflowEditor } from './pages/workflow-editor.tsx'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { App } from './app.tsx'
import { WorkflowList, RunList } from './pages/home.tsx'
import './styles/index.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <Routes>
        <Route element={<App />}>
          <Route index element={<WorkflowList />} />
          <Route path="workflows/:id" element={<WorkflowEditor />} />
          <Route path="runs" element={<RunList />} />
        </Route>
      </Routes>
    </BrowserRouter>
  </StrictMode>,
)
