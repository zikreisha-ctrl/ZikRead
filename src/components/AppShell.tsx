import type { ReactNode } from 'react'
import {
  BookOpen,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Home,
  Layers3,
  Menu,
  Moon,
  Search,
  Sun,
  WifiOff,
} from 'lucide-react'
import { useTheme } from '@/theme/ThemeProvider'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'

export type MobileTabId = 'overview' | 'notebooks' | 'srs' | 'assignments' | 'more'

interface AppShellProps {
  collapsed: boolean
  rail: ReactNode
  mobileDrawerOpen: boolean
  onMobileDrawerChange: (open: boolean) => void
  mobileDrawerContent: ReactNode
  breadcrumbParent: string
  breadcrumbCurrent: string
  canGoBack?: boolean
  onBack?: () => void
  miniTimer?: ReactNode
  online: boolean
  onOpenSearch: () => void
  activeMobileTab: MobileTabId
  onSelectMobileTab: (tab: MobileTabId) => void
  children: ReactNode
}

export function AppShell({
  collapsed,
  rail,
  mobileDrawerOpen,
  onMobileDrawerChange,
  mobileDrawerContent,
  breadcrumbParent,
  breadcrumbCurrent,
  canGoBack,
  onBack,
  miniTimer,
  online,
  onOpenSearch,
  activeMobileTab,
  onSelectMobileTab,
  children,
}: AppShellProps) {
  const { theme, toggle } = useTheme()

  return (
    <div className={collapsed ? 'app-shell sidebar-collapsed' : 'app-shell'}>
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>

      <aside className="desktop-rail" aria-label="Primary sidebar">
        {rail}
      </aside>

      <div className="workspace">
        <header className="top-bar">
          <div className="top-bar-left">
            {canGoBack && onBack && (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="mobile-back-btn"
                aria-label="Go back"
                onClick={onBack}
              >
                <ChevronLeft size={18} strokeWidth={1.5} aria-hidden="true" />
              </Button>
            )}
            <nav className="breadcrumb" aria-label="Breadcrumb">
              <span className="breadcrumb-parent">{breadcrumbParent}</span>
              <ChevronRight
                size={14}
                strokeWidth={1.5}
                className="breadcrumb-sep shrink-0 text-ink-faint"
                aria-hidden="true"
              />
              <span className="breadcrumb-current">{breadcrumbCurrent}</span>
            </nav>
          </div>

          <div className="top-bar-right">
            {miniTimer && <div className="mini-timer-desktop">{miniTimer}</div>}
            {!online && (
              <span
                className="offline-dot"
                role="status"
                aria-label="Offline. Local storage available"
                title="Offline. Changes are saved on this device."
              >
                <WifiOff size={15} strokeWidth={1.5} aria-hidden="true" />
              </span>
            )}
            <button
              type="button"
              className="cmd-k-trigger"
              aria-label="Quick search"
              onClick={onOpenSearch}
            >
              <Search size={14} strokeWidth={1.5} aria-hidden="true" />
              <span className="cmd-k-label">⌘K</span>
            </button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              onClick={toggle}
            >
              {theme === 'dark' ? (
                <Sun size={16} strokeWidth={1.5} aria-hidden="true" />
              ) : (
                <Moon size={16} strokeWidth={1.5} aria-hidden="true" />
              )}
            </Button>
          </div>
        </header>

        <main id="main-content" className="main-content" tabIndex={-1}>
          {children}
        </main>
      </div>

      <nav className="mobile-bottom-bar" aria-label="Mobile navigation">
        <button
          type="button"
          className="mobile-tab"
          aria-current={activeMobileTab === 'overview' ? 'page' : undefined}
          onClick={() => onSelectMobileTab('overview')}
        >
          <Home size={20} strokeWidth={1.5} aria-hidden="true" />
          <span>Home</span>
        </button>
        <button
          type="button"
          className="mobile-tab"
          aria-current={activeMobileTab === 'notebooks' ? 'page' : undefined}
          onClick={() => onSelectMobileTab('notebooks')}
        >
          <BookOpen size={20} strokeWidth={1.5} aria-hidden="true" />
          <span>Reader</span>
        </button>
        <button
          type="button"
          className="mobile-tab"
          aria-current={activeMobileTab === 'srs' ? 'page' : undefined}
          onClick={() => onSelectMobileTab('srs')}
        >
          <Layers3 size={20} strokeWidth={1.5} aria-hidden="true" />
          <span>Review</span>
        </button>
        <button
          type="button"
          className="mobile-tab"
          aria-current={activeMobileTab === 'assignments' ? 'page' : undefined}
          onClick={() => onSelectMobileTab('assignments')}
        >
          <CalendarDays size={20} strokeWidth={1.5} aria-hidden="true" />
          <span>Planner</span>
        </button>
        <button
          type="button"
          className="mobile-tab"
          aria-current={activeMobileTab === 'more' ? 'page' : undefined}
          onClick={() => onSelectMobileTab('more')}
        >
          <Menu size={20} strokeWidth={1.5} aria-hidden="true" />
          <span>More</span>
        </button>
      </nav>

      <Sheet open={mobileDrawerOpen} onOpenChange={onMobileDrawerChange}>
        <SheetContent side="bottom" className="px-4 pt-5 pb-6">
          <SheetTitle className="sr-only">Workspace navigation</SheetTitle>
          <SheetDescription className="sr-only">
            Choose a view, academic year, semester, or course.
          </SheetDescription>
          {mobileDrawerContent}
        </SheetContent>
      </Sheet>
    </div>
  )
}
