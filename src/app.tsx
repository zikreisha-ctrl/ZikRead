import { lazy, Suspense, useEffect, useState, type CSSProperties } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import {
  BookOpen,
  Books,
  Brain,
  CalendarBlank,
  CheckSquare,
  Cloud,
  FileText,
  GraduationCap,
  House,
  Plus,
  SidebarSimple,
  SlidersHorizontal,
  Stack,
  Timer,
  Trash,
} from '@phosphor-icons/react'
import { db, newId, type Workspace } from '@/db/dexie'
import { addExampleSemester } from '@/db/example'
import type { Course, LinkedResource } from '@/types/domain'
import { courseColor } from '@/theme/course-color'
import { AppShell, type MobileTabId } from '@/components/AppShell'
import { Field, formText, IconButton, Modal, Notice, requiredText, SaveForm, Select } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { CourseGrades, GradeScaleModal, Simulator } from '@/features/grades'
import { Overview } from '@/features/overview'
import { Assignments, Timetable } from '@/features/planner'
import { FocusTimerPanel, MiniTimer, Pomodoro } from '@/features/pomodoro'
import { SyncSettings, watchSync } from '@/features/sync/settings'
import { CollaborativeNotes } from '@/features/sync/notes'
import '@/features/teacher/teacher.css'
import { watchTimer } from '@/features/pomodoro-store'

const DocumentLibrary = lazy(() => import('@/features/documents/library').then(module => ({ default: module.DocumentLibrary })))
const DeckLibrary = lazy(() => import('@/features/recall/decks').then(module => ({ default: module.DeckLibrary })))
const MemorizeLibrary = lazy(() => import('@/features/recall/memorize').then(module => ({ default: module.MemorizeLibrary })))

export type StudyTab = 'notebooks' | 'exercises' | 'srs' | 'memorize'

const studyTabs: ReadonlyArray<{ id: StudyTab; label: string; icon: typeof BookOpen }> = [
  { id: 'notebooks', label: 'Notebooks', icon: BookOpen },
  { id: 'exercises', label: 'Exercises', icon: FileText },
  { id: 'srs', label: 'Flashcards', icon: Stack },
  { id: 'memorize', label: 'Memorize', icon: Brain },
]

const navigation = [
  { id: 'overview', label: 'Home', icon: House },
  { id: 'study', label: 'Study', icon: Books },
  { id: 'assignments', label: 'Tasks', icon: CheckSquare },
  { id: 'timetable', label: 'Timetable', icon: CalendarBlank },
  { id: 'simulator', label: 'Grades & CGPA', icon: GraduationCap },
  { id: 'focus', label: 'Focus timer', icon: Timer },
] as const

type View = typeof navigation[number]['id'] | 'course'
type Context = { yearId?: string; semesterId?: string; courseId?: string }
type ContextKind = 'year' | 'semester' | 'course'
type DialogState = ContextKind | 'editCourse' | 'search' | 'scale' | 'settings' | 'notes' | 'example' | null

function readContext(): Context {
  try {
    return JSON.parse(localStorage.getItem('zikread-context') ?? '{}') as Context
  } catch {
    return {}
  }
}

function readLocationState(): { view: View; studyTab: StudyTab } {
  const params = new URL(location.href).searchParams
  const rawView = params.get('view')
  const rawTab = params.get('tab') as StudyTab | null
  if (rawView === 'notebooks' || rawView === 'exercises' || rawView === 'srs' || rawView === 'memorize') {
    return { view: 'study', studyTab: rawView }
  }
  if (rawView === 'study') {
    const validTab = studyTabs.find(t => t.id === rawTab)?.id ?? 'notebooks'
    return { view: 'study', studyTab: validTab }
  }
  if (rawView === 'grades') return { view: 'simulator', studyTab: 'notebooks' }
  if (rawView === 'tasks') return { view: 'assignments', studyTab: 'notebooks' }
  if (rawView === 'course') return { view: 'course', studyTab: 'notebooks' }
  const matched = navigation.find(item => item.id === rawView)?.id ?? 'overview'
  return { view: matched, studyTab: studyTabs.find(t => t.id === rawTab)?.id ?? 'notebooks' }
}

export function App() {
  const data = useLiveQuery(() => db.readWorkspace())
  const [storageError, setStorageError] = useState('')
  useEffect(() => {
    void db.open().catch(() => setStorageError('Local storage is unavailable. Open this app in a browser that allows IndexedDB.'))
    const stopTimer = watchTimer()
    const stopSync = watchSync()
    return () => {
      stopTimer()
      stopSync?.()
    }
  }, [])
  if (storageError) return <main className="loading"><Notice>{storageError}</Notice></main>
  return data ? (
    <WorkspaceApp data={data} />
  ) : (
    <main className="loading">
      <BookOpen size={20} weight="regular" aria-hidden="true" />
      <span>Loading workspace…</span>
    </main>
  )
}

function WorkspaceApp({ data }: { data: Workspace }) {
  const [context, setContext] = useState(readContext)
  const [view, setView] = useState<View>(() => readLocationState().view)
  const [studyTab, setStudyTab] = useState<StudyTab>(() => readLocationState().studyTab)
  const [dialog, setDialog] = useState<DialogState>(null)
  const [remove, setRemove] = useState<{ kind: ContextKind; id: string; name: string } | null>(null)
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('zikread.rail') === 'collapsed')
  const [drawer, setDrawer] = useState(false)
  const [focusOpen, setFocusOpen] = useState(false)
  const [readerOpen, setReaderOpen] = useState(false)
  const [deepLinkDoc, setDeepLinkDoc] = useState<{ id: string; page?: number; nonce: number }>()
  const [deepLinkDeck, setDeepLinkDeck] = useState<{ id: string; nonce: number }>()
  const [deepLinkPassage, setDeepLinkPassage] = useState<{ id: string; nonce: number }>()
  const [online, setOnline] = useState(navigator.onLine)

  const year = data.years.find(row => row.id === context.yearId) ?? data.years[0]
  const semesters = data.semesters.filter(row => row.yearId === year?.id)
  const semester = semesters.find(row => row.id === context.semesterId) ?? semesters[0]
  const courses = data.courses.filter(row => row.semesterId === semester?.id).sort((a, b) => a.code.localeCompare(b.code))
  const course = courses.find(row => row.id === context.courseId)
  const courseIds = new Set(courses.map(row => row.id))
  const assessments = data.assessments.filter(row => courseIds.has(row.courseId))
  const assignments = data.assignments.filter(row => courseIds.has(row.courseId))
  const current = view === 'course' && !course ? 'overview' : view
  const activeNav = navigation.find(item => item.id === current)
  const add = () => setDialog(semester ? 'course' : year ? 'semester' : 'year')

  function go(next: View, nextStudyTab?: StudyTab) {
    setView(next)
    if (nextStudyTab) setStudyTab(nextStudyTab)
    setDrawer(false)
    if (next === 'focus') setFocusOpen(false)
    const url = new URL(location.href)
    url.searchParams.delete('tab')
    if (next === 'overview') {
      url.searchParams.delete('view')
    } else if (next === 'study') {
      const tab = nextStudyTab ?? studyTab
      url.searchParams.set('view', 'study')
      url.searchParams.set('tab', tab)
    } else {
      url.searchParams.set('view', next)
    }
    if (url.href !== location.href) {
      history.pushState(null, '', url)
      window.scrollTo(0, 0)
    }
  }

  function switchStudyTab(tab: StudyTab) {
    setStudyTab(tab)
    setDeepLinkDoc(undefined)
    const url = new URL(location.href)
    url.searchParams.set('view', 'study')
    url.searchParams.set('tab', tab)
    if (url.href !== location.href) {
      history.replaceState(null, '', url)
    }
  }

  function openCourse(row: Course) {
    const parent = data.semesters.find(item => item.id === row.semesterId)
    setContext({ yearId: parent?.yearId, semesterId: row.semesterId, courseId: row.id })
    go('course')
  }

  function openLinkedResource(resource: LinkedResource) {
    const nonce = Date.now()
    if (resource.kind === 'course') {
      const target = data.courses.find(c => c.id === resource.id)
      if (target) openCourse(target)
      return
    }
    if (resource.kind === 'notebook') {
      setDeepLinkDoc({ id: resource.id, page: resource.page ? Math.max(0, resource.page - 1) : undefined, nonce })
      go('study', 'notebooks')
      return
    }
    if (resource.kind === 'exercise') {
      setDeepLinkDoc({ id: resource.id, page: resource.page ? Math.max(0, resource.page - 1) : undefined, nonce })
      go('study', 'exercises')
      return
    }
    if (resource.kind === 'deck') {
      setDeepLinkDeck({ id: resource.id, nonce })
      go('study', 'srs')
      return
    }
    if (resource.kind === 'memorize') {
      setDeepLinkPassage({ id: resource.id, nonce })
      go('study', 'memorize')
    }
  }

  useEffect(() => {
    localStorage.setItem('zikread-context', JSON.stringify(context))
  }, [context])

  useEffect(() => {
    localStorage.setItem('zikread.rail', collapsed ? 'collapsed' : 'expanded')
  }, [collapsed])

  useEffect(() => {
    function onConnection() { setOnline(navigator.onLine) }
    function onPop() {
      const next = readLocationState()
      setView(next.view)
      setStudyTab(next.studyTab)
    }
    function onShortcut(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k' && !event.repeat) {
        event.preventDefault()
        setDialog(previous => previous === null ? 'search' : previous)
      }
    }
    window.addEventListener('online', onConnection)
    window.addEventListener('offline', onConnection)
    window.addEventListener('popstate', onPop)
    window.addEventListener('keydown', onShortcut)
    return () => {
      window.removeEventListener('online', onConnection)
      window.removeEventListener('offline', onConnection)
      window.removeEventListener('popstate', onPop)
      window.removeEventListener('keydown', onShortcut)
    }
  }, [])

  function openDialog(next: DialogState) {
    setDrawer(false)
    setFocusOpen(false)
    setDialog(next)
  }

  const activeMobileTab: MobileTabId =
    current === 'overview' || current === 'course'
      ? 'overview'
      : current === 'study'
        ? 'study'
        : current === 'focus'
          ? 'focus'
          : current === 'assignments' || current === 'timetable'
            ? 'tasks'
            : 'grades'

  function handleMobileTab(tab: MobileTabId) {
    if (tab === 'focus') {
      setFocusOpen(prev => !prev)
      return
    }
    if (tab === 'overview') go('overview')
    else if (tab === 'study') go('study')
    else if (tab === 'tasks') go('assignments')
    else if (tab === 'grades') go('simulator')
  }

  function renderNavContent(isCompact: boolean, isMobile: boolean) {
    return (
      <>
        {!isMobile && (
          <button
            type="button"
            className="rail-brand"
            onClick={() => go('overview')}
            aria-label="ZikRead overview"
          >
            <BookOpen size={18} weight="fill" className="text-accent shrink-0" aria-hidden="true" />
            <span>ZikRead</span>
          </button>
        )}

        <nav className="rail-nav" aria-label="Workspace views">
          {navigation.map(item => {
            const isActive = item.id === 'focus' ? (current === 'focus' || focusOpen) : current === item.id
            return (
              <button
                type="button"
                key={item.id}
                className="rail-nav-item"
                title={item.label}
                aria-label={item.label}
                aria-current={current === item.id ? 'page' : undefined}
                onClick={() => {
                  if (item.id === 'focus' && !isMobile) {
                    setFocusOpen(prev => !prev)
                  } else {
                    go(item.id)
                  }
                }}
              >
                <item.icon size={18} weight={isActive ? 'fill' : 'regular'} aria-hidden="true" />
                <span>{item.label}</span>
              </button>
            )
          })}
        </nav>

        {!isCompact && (
          <div className="rail-academic">
            <div className="rail-group-label">Courses</div>
            <div className="context-group">
              <label htmlFor={isMobile ? 'drawer-year' : 'year'}>Year</label>
              <div>
                <Select
                  id={isMobile ? 'drawer-year' : 'year'}
                  value={year?.id ?? ''}
                  onChange={event => {
                    setContext({ yearId: event.target.value })
                    if (current === 'course') go('overview')
                  }}
                >
                  {!year && <option value="">Select year</option>}
                  {data.years.map(row => (
                    <option value={row.id} key={row.id}>{row.name}</option>
                  ))}
                </Select>
                <IconButton icon={Plus} label="Add year" onClick={() => openDialog('year')} />
              </div>
            </div>

            <div className="context-group">
              <label htmlFor={isMobile ? 'drawer-semester' : 'semester'}>Semester</label>
              <div>
                <Select
                  id={isMobile ? 'drawer-semester' : 'semester'}
                  value={semester?.id ?? ''}
                  onChange={event => {
                    setContext({ yearId: year?.id, semesterId: event.target.value })
                    if (current === 'course') go('overview')
                  }}
                >
                  {!semester && <option value="">Select semester</option>}
                  {semesters.map(row => (
                    <option value={row.id} key={row.id}>{row.name}</option>
                  ))}
                </Select>
                <IconButton icon={Plus} label="Add semester" disabled={!year} onClick={() => openDialog('semester')} />
              </div>
            </div>

            <div className="courses-sidebar">
              <div className="courses-sidebar-head">
                <span className="text-xs text-ink-faint px-2">Active</span>
                <IconButton icon={Plus} label="Add course" disabled={!semester} onClick={() => openDialog('course')} />
              </div>
              {courses.map(row => (
                <button
                  type="button"
                  key={row.id}
                  className="rail-nav-item"
                  title={row.name}
                  aria-current={current === 'course' && course?.id === row.id ? 'page' : undefined}
                  onClick={() => openCourse(row)}
                >
                  <span
                    className="course-dot"
                    style={{ '--course': courseColor(row.id) } as CSSProperties}
                  />
                  <span>{row.code} · {row.name}</span>
                </button>
              ))}
            </div>

            {(year || semester) && (
              <div className="academic-delete">
                {year && (
                  <IconButton
                    icon={Trash}
                    label="Delete current year"
                    onClick={() => {
                      setDrawer(false)
                      setRemove({ kind: 'year', id: year.id, name: year.name })
                    }}
                  />
                )}
                {semester && (
                  <IconButton
                    icon={Trash}
                    label="Delete current semester"
                    onClick={() => {
                      setDrawer(false)
                      setRemove({ kind: 'semester', id: semester.id, name: semester.name })
                    }}
                  />
                )}
              </div>
            )}
          </div>
        )}

        <div className="rail-footer">
          <div className="flex items-center gap-1">
            <IconButton icon={Cloud} label="Settings" onClick={() => openDialog('settings')} />
            <IconButton icon={SlidersHorizontal} label="Grade scale settings" onClick={() => openDialog('scale')} />
          </div>
          {!isMobile && (
            <IconButton
              icon={SidebarSimple}
              weight={collapsed ? 'fill' : 'regular'}
              label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              onClick={() => setCollapsed(prev => !prev)}
            />
          )}
        </div>
      </>
    )
  }

  const activeStudyMeta = studyTabs.find(t => t.id === studyTab) ?? studyTabs[0]
  const breadcrumbParent =
    current === 'course'
      ? (semester?.name ?? 'Courses')
      : current === 'study'
        ? 'Study'
        : 'ZikRead'
  const breadcrumbCurrent =
    current === 'course' && course
      ? course.code
      : current === 'study'
        ? activeStudyMeta.label
        : (activeNav?.label ?? 'Home')

  return (
    <>
      <AppShell
        collapsed={collapsed}
        rail={renderNavContent(collapsed, false)}
        mobileDrawerOpen={drawer}
        onMobileDrawerChange={setDrawer}
        mobileDrawerContent={renderNavContent(false, true)}
        focusOpen={focusOpen}
        onFocusOpenChange={setFocusOpen}
        focusPanelContent={
          <FocusTimerPanel
            courses={data.courses}
            sessions={data.sessions}
            compact
            onClose={() => setFocusOpen(false)}
          />
        }
        breadcrumbParent={breadcrumbParent}
        breadcrumbCurrent={breadcrumbCurrent}
        canGoBack={current !== 'overview'}
        onBack={() => go('overview')}
        miniTimer={<MiniTimer panelOpen={focusOpen} onOpenPanel={() => setFocusOpen(prev => !prev)} />}
        online={online}
        onOpenSearch={() => setDialog('search')}
        activeMobileTab={activeMobileTab}
        onSelectMobileTab={handleMobileTab}
      >
        {current === 'overview' ? (
          <Overview
            year={year}
            semester={semester}
            courses={courses}
            assessments={assessments}
            assignments={assignments}
            sessions={data.sessions.filter(row => row.courseId === null || courseIds.has(row.courseId))}
            openCourse={openCourse}
            onAdd={add}
            onExample={!data.years.length ? () => setDialog('example') : undefined}
            onSimulator={() => go('simulator')}
            onAssignments={() => go('assignments')}
            onTimer={() => setFocusOpen(true)}
          />
        ) : current === 'study' ? (
          <div className="study-hub">
            {!readerOpen && (
              <div
                className="study-switcher-sticky"
                role="tablist"
                aria-label="Study workspace sections"
                style={{ '--tab-index': Math.max(0, studyTabs.findIndex(t => t.id === studyTab)) } as CSSProperties}
              >
                <span className="study-switcher-slider" aria-hidden="true" />
                {studyTabs.map(tab => {
                  const active = studyTab === tab.id
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      className="study-switcher-tab"
                      onClick={() => switchStudyTab(tab.id)}
                    >
                      <tab.icon size={16} weight={active ? 'fill' : 'regular'} aria-hidden="true" />
                      <span>{tab.label}</span>
                    </button>
                  )
                })}
              </div>
            )}

            <Suspense fallback={<p className="quiet" role="status">Loading…</p>}>
              {studyTab === 'notebooks' && (
                <DocumentLibrary
                  key={`notebook-${deepLinkDoc?.nonce ?? 0}`}
                  docKind="notebook"
                  courses={courses}
                  allCourses={data.courses}
                  initialDocId={deepLinkDoc?.id}
                  initialPage={deepLinkDoc?.page}
                  onReaderOpenChange={setReaderOpen}
                />
              )}
              {studyTab === 'exercises' && (
                <DocumentLibrary
                  key={`exercise-${deepLinkDoc?.nonce ?? 0}`}
                  docKind="exercise"
                  courses={courses}
                  allCourses={data.courses}
                  initialDocId={deepLinkDoc?.id}
                  initialPage={deepLinkDoc?.page}
                  onReaderOpenChange={setReaderOpen}
                />
              )}
              {studyTab === 'srs' && (
                <DeckLibrary
                  key={`srs-${deepLinkDeck?.nonce ?? 0}`}
                  data={data}
                  initialCourse={course?.id ?? courses[0]?.id}
                  initialDeckId={deepLinkDeck?.id}
                />
              )}
              {studyTab === 'memorize' && (
                <MemorizeLibrary
                  key={`memorize-${deepLinkPassage?.nonce ?? 0}`}
                  data={data}
                  initialCourse={course?.id ?? courses[0]?.id}
                  initialPassageId={deepLinkPassage?.id}
                />
              )}
            </Suspense>
          </div>
        ) : (
          <>
            <div className="page-header">
              <div>
                {(current === 'course' || (year && semester)) && (
                  <div className="page-header-meta">
                    {current === 'course' && course && (
                      <span
                        className="course-dot"
                        style={{ '--course': courseColor(course.id) } as CSSProperties}
                      />
                    )}
                    <span>{current === 'course' ? course?.code : `${year?.name} · ${semester?.name}`}</span>
                  </div>
                )}
                <h1>{current === 'course' ? course?.name : activeNav?.label}</h1>
                {current === 'course' && course && (
                  <p>
                    <span className="font-mono-num">{course.creditHours}</span> credit hours · Target {course.targetGrade}
                  </p>
                )}
              </div>
              {current === 'course' && course && (
                <div className="inline-actions">
                  <Button variant="secondary" size="sm" onClick={() => setDialog('scale')}>
                    Edit Grade Scale
                  </Button>
                  <Button variant="secondary" size="sm" onClick={() => setDialog('editCourse')}>
                    Edit course
                  </Button>
                  <IconButton
                    icon={Trash}
                    label="Delete course"
                    onClick={() => setRemove({ kind: 'course', id: course.id, name: course.name })}
                  />
                </div>
              )}
            </div>

            {current === 'course' && course && (
              <CourseGrades
                key={course.id}
                course={course}
                bands={data.bands}
                rows={assessments.filter(row => row.courseId === course.id)}
              />
            )}
            {current === 'simulator' && (
              <Simulator
                key={semester?.id}
                semesterId={semester?.id}
                yearId={year?.id}
                courses={courses}
                rows={assessments}
                bands={data.bands}
                onOpenScale={() => setDialog('scale')}
                onEnsureContext={next => setContext(prev => ({ ...prev, ...next }))}
              />
            )}
            {current === 'timetable' && (
              <Timetable
                key={semester?.id}
                courses={courses}
                entries={data.timetable.filter(row => courseIds.has(row.courseId))}
              />
            )}
            {current === 'assignments' && (
              <Assignments
                key={semester?.id}
                courses={courses}
                assignments={assignments}
                onOpenResource={openLinkedResource}
              />
            )}
            {current === 'focus' && <Pomodoro courses={data.courses} sessions={data.sessions} />}
          </>
        )}
      </AppShell>

      {dialog === 'settings' && (
        <Modal title="Settings" description="Manage cloud sync and workspace preferences." close={() => setDialog(null)}>
          <h3>Sync Status</h3>
          <SyncSettings />
          <div className="inline-actions pt-2">
            <Button variant="secondary" size="sm" onClick={() => setDialog('notes')}>Workspace notes</Button>
            <Button variant="secondary" size="sm" onClick={() => setDialog('scale')}>Grade scale settings</Button>
          </div>
        </Modal>
      )}

      {dialog === 'notes' && (
        <Modal title="Workspace notes" description="Notes are saved here as you type and merge when cloud sync connects." close={() => setDialog('settings')}>
          <CollaborativeNotes />
        </Modal>
      )}

      {dialog === 'scale' && <GradeScaleModal bands={data.bands} close={() => setDialog(null)} />}

      {dialog === 'search' && (
        <SearchModal
          data={data}
          close={() => setDialog(null)}
          openCourse={openCourse}
          go={go}
          openAssignment={assignmentId => {
            const selected = data.assignments.find(row => row.id === assignmentId)
            const parentCourse = data.courses.find(row => row.id === selected?.courseId)
            const parent = data.semesters.find(row => row.id === parentCourse?.semesterId)
            setContext({ yearId: parent?.yearId, semesterId: parent?.id, courseId: parentCourse?.id })
            go('assignments')
          }}
        />
      )}

      {dialog === 'year' && (
        <Modal title="Add academic year" description="Group semesters under an academic year." close={() => setDialog(null)}>
          <SaveForm
            action="Add year"
            close={() => setDialog(null)}
            onSave={async fields => {
              const id = newId()
              await db.academic_years.add({ id, name: requiredText(fields, 'name', 'a year name') })
              setContext({ yearId: id })
              go('overview')
            }}
          >
            <Field label="Year name">
              <Input name="name" required maxLength={100} placeholder="2026 / 2027" />
            </Field>
          </SaveForm>
        </Modal>
      )}

      {dialog === 'semester' && year && (
        <Modal title="Add semester" description={`Create a semester in ${year.name}.`} close={() => setDialog(null)}>
          <SaveForm
            action="Add semester"
            close={() => setDialog(null)}
            onSave={async fields => {
              const id = newId()
              await db.createSemester({ id, yearId: year.id, name: requiredText(fields, 'name', 'a semester name') })
              setContext({ yearId: year.id, semesterId: id })
              go('overview')
            }}
          >
            <Field label="Semester name">
              <Input name="name" required maxLength={100} placeholder="Semester 1" />
            </Field>
          </SaveForm>
        </Modal>
      )}

      {(dialog === 'course' || dialog === 'editCourse') && semester && (
        <CourseModal
          semesterId={semester.id}
          bands={data.bands}
          course={dialog === 'editCourse' ? course : undefined}
          saved={row => {
            setContext({ yearId: year?.id, semesterId: semester.id, courseId: row.id })
            go('course')
          }}
          close={() => setDialog(null)}
        />
      )}

      {dialog === 'example' && (
        <Modal title="Load example semester?" description="Add four example courses, sample marks, class meetings, and assignments to this device." close={() => setDialog(null)}>
          <SaveForm
            action="Load example"
            close={() => setDialog(null)}
            onSave={async () => {
              setContext(await addExampleSemester())
              go('overview')
            }}
          />
        </Modal>
      )}

      {remove && (
        <Modal
          title={`Delete ${remove.name}?`}
          description="Courses in this selection and their marks, assignments, timetable entries, and tagged sessions will be deleted."
          close={() => setRemove(null)}
        >
          <SaveForm
            action={`Delete ${remove.kind}`}
            destructive
            close={() => setRemove(null)}
            onSave={async () => {
              await db.deleteAcademicContext(remove.kind, remove.id)
              if (remove.kind === 'year') setContext({})
              if (remove.kind === 'semester') setContext({ yearId: year?.id })
              if (remove.kind === 'course') setContext({ yearId: year?.id, semesterId: semester?.id })
              go('overview')
            }}
          />
        </Modal>
      )}
    </>
  )
}

function CourseModal({ semesterId, course, bands, saved, close }: {
  semesterId: string; course?: Course; bands: Workspace['bands']; saved: (row: Course) => void; close: () => void
}) {
  return (
    <Modal title={course ? 'Edit course' : 'Add course'} description="Set the course details and target letter grade." close={close}>
      <SaveForm
        action={course ? 'Save course' : 'Add course'}
        close={close}
        onSave={async data => {
          const row = {
            id: course?.id ?? newId(),
            semesterId,
            code: requiredText(data, 'code', 'a course code'),
            name: requiredText(data, 'name', 'a course name'),
            creditHours: Number(data.get('credits')),
            accentColor: formText(data, 'color') || '#3D6B59',
            targetGrade: formText(data, 'target'),
          }
          if (course) {
            if (!(await db.courses.update(course.id, row))) throw new Error('This course was removed.')
          } else {
            await db.createCourse(row)
          }
          saved(row)
        }}
      >
        <Field label="Code">
          <Input name="code" required defaultValue={course?.code} maxLength={30} spellCheck={false} placeholder="CS 301" />
        </Field>
        <Field label="Name">
          <Input name="name" required defaultValue={course?.name} maxLength={120} placeholder="Data Structures" />
        </Field>
        <div className="input-grid">
          <Field label="Credit hours">
            <Input name="credits" required type="number" defaultValue={course?.creditHours ?? 3} min="0" step="1" />
          </Field>
          <Field label="Marker color">
            <Input name="color" className="accent-input" type="color" defaultValue={course?.accentColor ?? '#3D6B59'} />
          </Field>
          <Field label="Target grade">
            <Select name="target" defaultValue={course?.targetGrade ?? bands[0].letter}>
              {course && !bands.some(band => band.letter === course.targetGrade) && (
                <option value={course.targetGrade}>{course.targetGrade}</option>
              )}
              {bands.map(band => (
                <option key={band.letter} value={band.letter}>{band.letter}</option>
              ))}
            </Select>
          </Field>
        </div>
      </SaveForm>
    </Modal>
  )
}

function SearchModal({ data, close, openCourse, go, openAssignment }: {
  data: Workspace; close: () => void; openCourse: (row: Course) => void; go: (view: View, tab?: StudyTab) => void; openAssignment: (id: string) => void
}) {
  const [query, setQuery] = useState('')
  const items = [
    ...navigation.map(item => ({ id: item.id, label: item.label, detail: 'View', icon: item.icon, open: () => go(item.id) })),
    ...studyTabs.map(tab => ({ id: `study-${tab.id}`, label: tab.label, detail: 'Study', icon: tab.icon, open: () => go('study', tab.id) })),
    ...data.courses.map(row => ({ id: row.id, label: `${row.code} · ${row.name}`, detail: 'Course', icon: GraduationCap, open: () => openCourse(row) })),
    ...data.assignments.map(row => ({ id: row.id, label: row.name, detail: 'Task', icon: CheckSquare, open: () => openAssignment(row.id) })),
  ].filter(item => item.label.toLowerCase().includes(query.trim().toLowerCase())).slice(0, 15)

  function open(item: typeof items[number]) {
    item.open()
    close()
  }

  return (
    <Modal title="Quick search" description="Jump to a view, course, or task." close={close}>
      <Input
        aria-label="Search workspace"
        placeholder="Search workspace…"
        value={query}
        onChange={e => setQuery(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter' && items[0]) open(items[0]) }}
      />
      <div className="search-results">
        {items.map(item => (
          <button type="button" key={item.id} onClick={() => open(item)}>
            <item.icon size={16} weight="regular" aria-hidden="true" />
            <span>{item.label}</span>
            <small>{item.detail}</small>
          </button>
        ))}
        {!items.length && <p className="quiet py-3">No matches found.</p>}
      </div>
    </Modal>
  )
}
