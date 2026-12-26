import { useEffect, useRef, type ReactNode } from 'react'
import {
  Books,
  CaretLeft,
  CaretRight,
  CheckSquare,
  GraduationCap,
  House,
  List,
  MagnifyingGlass,
  Moon,
  Sun,
  Timer,
  WifiSlash,
  X,
} from '@phosphor-icons/react'
import { useTheme } from '@/theme/ThemeProvider'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { formatTimer, useTimer } from '@/features/pomodoro-store'
import { useRemaining } from '@/features/pomodoro'

export type MobileTabId = 'overview' | 'study' | 'focus' | 'tasks' | 'grades'

interface AppShellProps {
  collapsed: boolean
  rail: ReactNode
  mobileDrawerOpen: boolean
  onMobileDrawerChange: (open: boolean) => void
  mobileDrawerContent: ReactNode
  focusOpen: boolean
  onFocusOpenChange: (open: boolean) => void
  focusPanelContent: ReactNode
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
  focusOpen,
  onFocusOpenChange,
  focusPanelContent,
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
  const focusRunning = useTimer(state => state.deadline !== null)
  const focusActive = useTimer(state => state.sessionId !== null || state.deadline !== null)
  const phase = useTimer(state => state.phase)
  const focusMinutes = useTimer(state => state.focusMinutes)
  const breakMinutes = useTimer(state => state.breakMinutes)
  const focusLeft = useRemaining()
  const popoverRef = useRef<HTMLDivElement>(null)

  const totalMs = (phase === 'focus' ? focusMinutes : breakMinutes) * 60_000
  const progress = focusActive && totalMs > 0 ? Math.max(0, Math.min(1, 1 - focusLeft / totalMs)) : 0
  const orbRadius = 24
  const orbCircumference = 2 * Math.PI * orbRadius
  const orbDashOffset = orbCircumference * (1 - progress)

  useEffect(() => {
    if (!focusOpen) return
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') onFocusOpenChange(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [focusOpen, onFocusOpenChange])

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
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="mobile-menu-btn top-bar-icon-btn"
              aria-label="Open navigation"
              onClick={() => onMobileDrawerChange(true)}
            >
              <List size={18} weight="bold" aria-hidden="true" />
            </Button>
            {canGoBack && onBack && (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="mobile-back-btn top-bar-icon-btn"
                aria-label="Go back"
                onClick={onBack}
              >
                <CaretLeft size={18} weight="bold" aria-hidden="true" />
              </Button>
            )}
            <nav className="breadcrumb" aria-label="Breadcrumb">
              <span className="breadcrumb-parent">{breadcrumbParent}</span>
              <CaretRight
                size={13}
                weight="bold"
                className="breadcrumb-sep shrink-0"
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
                <WifiSlash size={15} weight="bold" aria-hidden="true" />
              </span>
            )}
            <button
              type="button"
              className="cmd-k-trigger"
              aria-label="Quick search"
              onClick={onOpenSearch}
            >
              <MagnifyingGlass size={14} weight="bold" aria-hidden="true" />
              <span className="cmd-k-label">⌘K</span>
            </button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="top-bar-icon-btn"
              aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              onClick={toggle}
            >
              {theme === 'dark' ? (
                <Sun size={16} weight="bold" aria-hidden="true" />
              ) : (
                <Moon size={16} weight="bold" aria-hidden="true" />
              )}
            </Button>
          </div>
        </header>

        <main id="main-content" className="main-content" tabIndex={-1}>
          {children}
        </main>
      </div>

      {/* Focus Timer Floating Menu (Desktop Popover & Mobile Floating Orb Sheet) */}
      {focusOpen && (
        <>
          <div
            className="focus-backdrop"
            aria-hidden="true"
            onClick={() => onFocusOpenChange(false)}
          />
          <div
            ref={popoverRef}
            className="focus-floating-sheet"
            role="dialog"
            aria-label="Focus timer panel"
          >
            {focusPanelContent}
          </div>
        </>
      )}

      {/* 5-Tab Mobile Bottom Bar with Elevated Pokémon GO Center Focus Orb */}
      <nav className="mobile-bottom-bar" aria-label="Mobile navigation">
        <button
          type="button"
          className="mobile-tab"
          aria-current={activeMobileTab === 'overview' && !focusOpen ? 'page' : undefined}
          onClick={() => {
            onFocusOpenChange(false)
            onSelectMobileTab('overview')
          }}
        >
          <House size={21} weight={activeMobileTab === 'overview' && !focusOpen ? 'fill' : 'regular'} aria-hidden="true" />
          <span>Home</span>
        </button>

        <button
          type="button"
          className="mobile-tab"
          aria-current={activeMobileTab === 'study' && !focusOpen ? 'page' : undefined}
          onClick={() => {
            onFocusOpenChange(false)
            onSelectMobileTab('study')
          }}
        >
          <Books size={21} weight={activeMobileTab === 'study' && !focusOpen ? 'fill' : 'regular'} aria-hidden="true" />
          <span>Study</span>
        </button>

        <button
          type="button"
          className="mobile-tab mobile-tab-center"
          data-running={focusRunning ? 'true' : undefined}
          data-open={focusOpen ? 'true' : undefined}
          aria-expanded={focusOpen}
          aria-label={focusActive ? `Focus timer ${formatTimer(focusLeft)}` : 'Focus timer'}
          onClick={() => onSelectMobileTab('focus')}
        >
          <span className="mobile-focus-orb">
            {focusActive && (
              <svg
                className="mobile-focus-orb-ring"
                width="54"
                height="54"
                viewBox="0 0 54 54"
                aria-hidden="true"
              >
                <circle
                  cx="27"
                  cy="27"
                  r={orbRadius}
                  fill="none"
                  stroke="currentColor"
                  strokeOpacity="0.18"
                  strokeWidth="3"
                />
                <circle
                  cx="27"
                  cy="27"
                  r={orbRadius}
                  fill="none"
                  stroke="url(#pogo-orb-grad)"
                  strokeWidth="3"
                  strokeLinecap="round"
                  strokeDasharray={orbCircumference}
                  strokeDashoffset={orbDashOffset}
                  className="mobile-focus-orb-progress"
                />
                <defs>
                  <linearGradient id="pogo-orb-grad" x1="0%" y1="0%" x2="100%" y2="0%">
                    <stop offset="0%" stopColor="#9EE08E" />
                    <stop offset="100%" stopColor="#24CCAA" />
                  </linearGradient>
                </defs>
              </svg>
            )}
            <span className="mobile-focus-orb-icon">
              {focusOpen ? (
                <X size={22} weight="bold" aria-hidden="true" />
              ) : (
                <Timer size={22} weight={focusRunning ? 'fill' : 'bold'} aria-hidden="true" />
              )}
            </span>
          </span>
          <span className={focusActive ? 'font-mono-num mobile-orb-caption' : 'mobile-orb-caption'}>
            {focusActive ? formatTimer(focusLeft) : 'Focus'}
          </span>
        </button>

        <button
          type="button"
          className="mobile-tab"
          aria-current={activeMobileTab === 'tasks' && !focusOpen ? 'page' : undefined}
          onClick={() => {
            onFocusOpenChange(false)
            onSelectMobileTab('tasks')
          }}
        >
          <CheckSquare size={21} weight={activeMobileTab === 'tasks' && !focusOpen ? 'fill' : 'regular'} aria-hidden="true" />
          <span>Tasks</span>
        </button>

        <button
          type="button"
          className="mobile-tab"
          aria-current={activeMobileTab === 'grades' && !focusOpen ? 'page' : undefined}
          onClick={() => {
            onFocusOpenChange(false)
            onSelectMobileTab('grades')
          }}
        >
          <GraduationCap size={21} weight={activeMobileTab === 'grades' && !focusOpen ? 'fill' : 'regular'} aria-hidden="true" />
          <span>Grades</span>
        </button>
      </nav>

      <Sheet open={mobileDrawerOpen} onOpenChange={onMobileDrawerChange}>
        <SheetContent side="left" className="px-4 pt-5 pb-4">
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
