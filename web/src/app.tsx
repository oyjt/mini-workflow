import { useEffect, useState } from 'react'
import { NavLink, Outlet } from 'react-router-dom'
import { GitBranch, Workflow, History, Monitor, Moon, Sun, House, Settings } from 'lucide-react'
import { Button } from './components/ui/button.tsx'

type Theme = 'light' | 'dark' | 'system'
function isTheme(value: string | null): value is Theme {
  return value === 'light' || value === 'dark' || value === 'system'
}
function ThemeControl() {
  const [theme, setTheme] = useState<Theme>(() => {
    const stored = localStorage.getItem('studio-theme')
    return isTheme(stored) ? stored : 'system'
  })
  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)')
    const update = () =>
      document.documentElement.classList.toggle(
        'dark',
        theme === 'dark' || (theme === 'system' && media.matches),
      )
    update()
    localStorage.setItem('studio-theme', theme)
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [theme])
  const Icon = theme === 'system' ? Monitor : theme === 'dark' ? Moon : Sun
  const label = { light: '浅色', dark: '深色', system: '跟随系统' }[theme]
  return (
    <Button
      variant="ghost"
      size="sm"
      title="切换主题"
      onClick={() => setTheme(theme === 'system' ? 'light' : theme === 'light' ? 'dark' : 'system')}
    >
      <Icon size={16} />
      {label}
    </Button>
  )
}

export function App() {
  return (
    <div className="flex h-dvh min-h-0 flex-col overflow-hidden">
      <header className="flex min-h-14 shrink-0 flex-wrap items-center gap-x-4 border-b bg-card px-3 py-2 sm:px-5">
        <div className="order-1 flex items-center gap-2 font-semibold tracking-tight">
          <span className="grid size-8 place-items-center rounded-lg bg-primary text-primary-foreground">
            <GitBranch size={18} />
          </span>
          <span className="text-sm sm:text-base">Workflow Studio</span>
          <span className="hidden rounded border bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground sm:block">
            LOCAL
          </span>
        </div>
        <nav className="order-3 flex w-full justify-between gap-1 text-sm sm:order-2 sm:w-auto sm:justify-start">
          <NavLink
            to="/"
            end
            className={({ isActive }) =>
              'flex items-center gap-2 rounded-md px-3 py-2 ' +
              (isActive ? 'bg-muted font-medium' : 'text-muted-foreground hover:bg-muted')
            }
          >
            <House size={16} />
            首页
          </NavLink>
          <NavLink
            to="/workflows"
            className={({ isActive }) =>
              'flex items-center gap-2 rounded-md px-3 py-2 ' +
              (isActive ? 'bg-muted font-medium' : 'text-muted-foreground hover:bg-muted')
            }
          >
            <Workflow size={16} />
            工作流
          </NavLink>
          <NavLink
            to="/runs"
            className={({ isActive }) =>
              'flex items-center gap-2 rounded-md px-3 py-2 ' +
              (isActive ? 'bg-muted font-medium' : 'text-muted-foreground hover:bg-muted')
            }
          >
            <History size={16} />
            执行记录
          </NavLink>
          <NavLink
            to="/settings"
            className={({ isActive }) =>
              'flex items-center gap-2 rounded-md px-3 py-2 ' +
              (isActive ? 'bg-muted font-medium' : 'text-muted-foreground hover:bg-muted')
            }
          >
            <Settings size={16} />
            设置
          </NavLink>
        </nav>
        <div className="order-2 ml-auto sm:order-3">
          <ThemeControl />
        </div>
      </header>
      <main className="min-h-0 flex-1 overflow-auto">
        <Outlet />
      </main>
    </div>
  )
}
