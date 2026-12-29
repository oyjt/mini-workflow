import { useEffect, useState } from 'react'
import { NavLink, Outlet } from 'react-router-dom'
import { GitBranch, LayoutGrid, FileText, Monitor, Moon, Sun, House, Settings } from 'lucide-react'
import { Button } from './components/ui/button.tsx'
import manifest from '../../package.json'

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
      className="justify-start text-xs text-muted-foreground"
      onClick={() => setTheme(theme === 'system' ? 'light' : theme === 'light' ? 'dark' : 'system')}
    >
      <Icon size={15} />
      {label}
    </Button>
  )
}

const navItems = [
  { to: '/', label: '首页', icon: House },
  { to: '/workflows', label: '我的工作流', icon: LayoutGrid },
  { to: '/runs', label: '运行记录', icon: FileText },
  { to: '/settings', label: '设置', icon: Settings },
]

export function App() {
  return (
    <div className="flex h-dvh min-h-0 flex-col overflow-hidden md:flex-row">
      <aside
        aria-label="应用侧栏"
        className="flex shrink-0 flex-wrap items-center gap-2 border-b bg-sidebar text-sidebar-foreground px-3 py-2 md:w-52 md:flex-col md:items-stretch md:gap-0 md:border-r md:border-b-0 md:px-3 md:py-4"
      >
        <NavLink
          to="/"
          className="flex items-center gap-2 px-2 py-1 text-base font-bold tracking-tight md:mb-6"
        >
          <GitBranch size={24} className="text-brand" aria-hidden="true" />
          mini-workflow
        </NavLink>
        <nav
          aria-label="主导航"
          className="order-3 flex w-full justify-between gap-1 text-sm md:order-0 md:flex-col md:justify-start"
        >
          {navItems.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              end={to === '/'}
              className={({ isActive }) =>
                'flex items-center gap-2 rounded-md px-2.5 py-2.5 whitespace-nowrap md:px-3 ' +
                (isActive
                  ? 'bg-sidebar-accent font-semibold text-sidebar-accent-foreground'
                  : 'text-sidebar-foreground/85 hover:bg-sidebar-accent')
              }
            >
              <Icon size={17} />
              {label}
            </NavLink>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-2 md:mt-auto md:ml-0 md:justify-between">
          <span className="hidden rounded-md bg-muted px-2 py-1 text-xs font-medium text-muted-foreground md:inline">
            v{manifest.version}
          </span>
          <ThemeControl />
        </div>
      </aside>
      <main className="min-h-0 min-w-0 flex-1 overflow-auto">
        <Outlet />
      </main>
    </div>
  )
}
