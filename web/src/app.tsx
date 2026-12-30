import { useEffect, useState, type CSSProperties } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import { GitBranch, LayoutGrid, FileText, Monitor, Moon, Sun, House, Settings } from 'lucide-react'
import { Button } from './components/ui/button.tsx'
import {
  Sidebar,
  SidebarProvider,
  SidebarInset,
  SidebarTrigger,
  SidebarHeader,
  SidebarContent,
  SidebarFooter,
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuButton,
  useSidebar,
} from './components/ui/sidebar.tsx'
import manifest from '../../package.json'

type Theme = 'light' | 'dark' | 'system'
function isTheme(value: string | null): value is Theme {
  return value === 'light' || value === 'dark' || value === 'system'
}
function ThemeControl({ compact = false }: { compact?: boolean }) {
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
      size={compact ? 'icon-sm' : 'sm'}
      title="切换主题"
      aria-label={'切换主题：' + label}
      className="text-xs text-muted-foreground"
      onClick={() => setTheme(theme === 'system' ? 'light' : theme === 'light' ? 'dark' : 'system')}
    >
      <Icon size={15} />
      {!compact && label}
    </Button>
  )
}

const navItems = [
  { to: '/', label: '首页', icon: House },
  { to: '/workflows', label: '我的工作流', icon: LayoutGrid },
  { to: '/runs', label: '运行记录', icon: FileText },
  { to: '/settings', label: '设置', icon: Settings },
]

function Brand({ collapsed = false, close }: { collapsed?: boolean; close?: () => void }) {
  return (
    <NavLink
      to="/"
      aria-label="mini-workflow"
      onClick={close}
      className="flex min-w-0 shrink-0 items-center gap-2 rounded-md text-base font-bold tracking-tight"
    >
      <GitBranch size={24} className="shrink-0 text-brand" aria-hidden="true" />
      {!collapsed && <span>mini-workflow</span>}
    </NavLink>
  )
}

function AppLayout() {
  const { pathname } = useLocation()
  const { isMobile, state, openMobile, setOpenMobile } = useSidebar()
  const collapsed = !isMobile && state === 'collapsed'
  const close = () => {
    if (isMobile) setOpenMobile(false)
  }
  useEffect(() => {
    setOpenMobile(false)
  }, [pathname, setOpenMobile])
  return (
    <>
      <Sidebar
        collapsible="icon"
        role={isMobile ? undefined : 'complementary'}
        aria-label="应用侧栏"
      >
        <SidebarHeader className="px-3 py-4 group-data-[collapsible=icon]:items-center group-data-[collapsible=icon]:px-1">
          <div className="flex min-w-0 items-center justify-between gap-1 group-data-[collapsible=icon]:flex-col">
            <Brand collapsed={collapsed} close={close} />
            <SidebarTrigger
              aria-label={isMobile ? '关闭导航' : collapsed ? '展开侧栏' : '折叠侧栏'}
              title={isMobile ? '关闭导航' : collapsed ? '展开侧栏' : '折叠侧栏'}
            />
          </div>
        </SidebarHeader>
        <SidebarContent className="px-3 pt-2 group-data-[collapsible=icon]:px-2">
          <nav aria-label="主导航">
            <SidebarMenu>
              {navItems.map(({ to, label, icon: Icon }) => (
                <SidebarMenuItem key={to}>
                  <SidebarMenuButton
                    asChild
                    tooltip={label}
                    isActive={
                      to === '/'
                        ? pathname === '/'
                        : pathname === to || pathname.startsWith(to + '/')
                    }
                    className="h-10 px-3 data-[active=true]:font-semibold"
                  >
                    <NavLink to={to} end={to === '/'} onClick={close}>
                      <Icon />
                      <span className="group-data-[collapsible=icon]:sr-only">{label}</span>
                    </NavLink>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </nav>
        </SidebarContent>
        <SidebarFooter className="px-3 pb-4 group-data-[collapsible=icon]:items-center group-data-[collapsible=icon]:px-1">
          <div className="flex items-center justify-between gap-1">
            {!collapsed && (
              <span className="rounded-md bg-muted px-2 py-1 text-xs font-medium text-muted-foreground">
                v{manifest.version}
              </span>
            )}
            {!isMobile && <ThemeControl compact={collapsed} />}
          </div>
        </SidebarFooter>
      </Sidebar>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {isMobile && (
          <header className="flex shrink-0 items-center gap-2 border-b bg-sidebar px-3 py-2 text-sidebar-foreground">
            <SidebarTrigger
              data-mobile-sidebar-trigger
              aria-label="打开主导航"
              aria-expanded={openMobile}
              title="打开主导航"
            />
            <Brand close={close} />
            <div className="ml-auto">
              <ThemeControl />
            </div>
          </header>
        )}
        <SidebarInset className="block min-h-0 min-w-0 flex-1 overflow-auto">
          <Outlet />
        </SidebarInset>
      </div>
    </>
  )
}

export function App() {
  return (
    <SidebarProvider
      className="h-dvh min-h-0 overflow-hidden"
      style={{ '--sidebar-width': '13rem' } as CSSProperties}
    >
      <AppLayout />
    </SidebarProvider>
  )
}
