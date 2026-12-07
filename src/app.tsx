import { lazy, Suspense, useEffect, useState, type CSSProperties } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import {
  BookOpen, Brain, CalendarDays, Cloud, FileQuestion, Layers3, ChevronRight, ClipboardList, Database, GraduationCap, LayoutDashboard, Menu, Moon, PanelLeftClose,
  PanelLeftOpen, Plus, Search, Settings2, Sun, Target, Timer, Trash2, WifiOff,
} from 'lucide-react'
import { db, newId, type Workspace } from '@/db/dexie'
import { addExampleSemester } from '@/db/example'
import type { Course } from '@/types/domain'
import { Field, formText, IconButton, Modal, Notice, requiredText, SaveForm, Select } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Sheet, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import { CourseGrades, GradeScaleModal, Simulator } from '@/features/grades'
import { Overview } from '@/features/overview'
import { Assignments, Timetable } from '@/features/planner'
import { MiniTimer, Pomodoro } from '@/features/pomodoro'
import { SyncSettings, watchSync } from '@/features/sync/settings'
import { CollaborativeNotes } from '@/features/sync/notes'
import '@/features/teacher/teacher.css'
import { watchTimer } from '@/features/pomodoro-store'

const DocumentLibrary = lazy(() => import('@/features/documents/library').then(module => ({ default: module.DocumentLibrary })))
const DeckLibrary = lazy(() => import('@/features/recall/decks').then(module => ({ default: module.DeckLibrary })))
const MemorizeLibrary = lazy(() => import('@/features/recall/memorize').then(module => ({ default: module.MemorizeLibrary })))

const navigation = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'simulator', label: 'CGPA simulator', icon: Target },
  { id: 'timetable', label: 'Timetable', icon: CalendarDays },
  { id: 'assignments', label: 'Assignments', icon: ClipboardList },
  { id: 'notebooks', label: 'Notebooks', icon: BookOpen },
  { id: 'exercises', label: 'Exercise Questions', icon: FileQuestion },
  { id: 'srs', label: 'SRS Cards', icon: Layers3 },
  { id: 'memorize', label: 'Memorize', icon: Brain },
  { id: 'focus', label: 'Focus timer', icon: Timer },
] as const
type View = typeof navigation[number]['id'] | 'course'
type Context = { yearId?: string; semesterId?: string; courseId?: string }
type ContextKind = 'year' | 'semester' | 'course'
type DialogState = ContextKind | 'editCourse' | 'search' | 'scale' | 'settings' | 'notes' | 'example' | null

function readContext(): Context {
  try { return JSON.parse(localStorage.getItem('zikread-context') ?? '{}') as Context } catch { return {} }
}

function readView(): View {
  const view = new URL(location.href).searchParams.get('view')
  if (view === 'course') return 'course'
  return navigation.find(item => item.id === view)?.id ?? 'overview'
}

export function App() {
  const data = useLiveQuery(() => db.readWorkspace())
  const [storageError, setStorageError] = useState('')
  useEffect(() => {
    void db.open().catch(() => setStorageError('Local storage is unavailable. Open this app in a browser that allows IndexedDB.'))
    const stopTimer = watchTimer()
    const stopSync = watchSync()
    return () => { stopTimer(); stopSync?.() }
  }, [])
  if (storageError) return <main className="loading"><Notice>{storageError}</Notice></main>
  return data ? <WorkspaceApp data={data} /> : <main className="loading"><BookOpen aria-hidden="true" />Loading your workspace…</main>
}

function WorkspaceApp({ data }: { data: Workspace }) {
  const [context, setContext] = useState(readContext)
  const [view, setView] = useState(readView)
  const [dialog, setDialog] = useState<DialogState>(null)
  const [remove, setRemove] = useState<{ kind: ContextKind; id: string; name: string } | null>(null)
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('zikread-sidebar') === 'collapsed')
  const [drawer, setDrawer] = useState(false)
  const [light, setLight] = useState(() => localStorage.getItem('zikread-theme') === 'light')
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

  function go(next: View) {
    setView(next)
    setDrawer(false)
    const url = new URL(location.href)
    if (next === 'overview') url.searchParams.delete('view')
    else url.searchParams.set('view', next)
    if (url.href !== location.href) {
      history.pushState(null, '', url)
      window.scrollTo(0, 0)
    }
  }

  function openCourse(row: Course) {
    const parent = data.semesters.find(item => item.id === row.semesterId)
    setContext({ yearId: parent?.yearId, semesterId: row.semesterId, courseId: row.id })
    go('course')
  }

  useEffect(() => {
    localStorage.setItem('zikread-context', JSON.stringify(context))
  }, [context])
  useEffect(() => {
    localStorage.setItem('zikread-sidebar', collapsed ? 'collapsed' : 'expanded')
  }, [collapsed])
  useEffect(() => {
    document.documentElement.classList.toggle('dark', !light)
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', light ? '#f6f2e9' : '#0c1016')
    localStorage.setItem('zikread-theme', light ? 'light' : 'dark')
  }, [light])
  useEffect(() => {
    function onConnection() { setOnline(navigator.onLine) }
    function onPop() { setView(readView()) }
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
    setDialog(next)
  }

  function sidebar(isCompact = false, isMobile = false) {
    return <>
      <div className="brand-row"><button type="button" className="brand" onClick={() => go('overview')} aria-label="ZikRead overview">
        <span className="brand-mark"><BookOpen size={21} strokeWidth={2.2} /></span><span>Zik<span>Read</span></span>
      </button>
      {!isCompact && !isMobile && <IconButton className="collapse-sidebar" icon={PanelLeftClose} label="Collapse sidebar" onClick={() => setCollapsed(true)} />}</div>
      <nav className="sidebar-nav" aria-label="Workspace views">
        {!isCompact && <div className="sidebar-label">Workspace</div>}
        {navigation.map(item => <button type="button" key={item.id} className="nav-item" title={item.label}
          aria-label={item.label} aria-current={current === item.id ? 'page' : undefined} onClick={() => go(item.id)}>
          <item.icon size={18} aria-hidden="true" /><span>{item.label}</span>
        </button>)}
      </nav>
      {!isCompact && <div className="academic-switcher">
        <div className="sidebar-label">Academic context</div>
        <div className="context-group">
          <label htmlFor={isMobile ? 'drawer-year' : 'year'}>Year</label>
          <div><Select id={isMobile ? 'drawer-year' : 'year'} value={year?.id ?? ''} onChange={event => {
            setContext({ yearId: event.target.value })
            if (current === 'course') go('overview')
          }}>
            {!year && <option value="">Select year</option>}{data.years.map(row => <option value={row.id} key={row.id}>{row.name}</option>)}
          </Select><IconButton icon={Plus} label="Add year" onClick={() => openDialog('year')} /></div>
        </div>
        <div className="context-group">
          <label htmlFor={isMobile ? 'drawer-semester' : 'semester'}>Semester</label>
          <div><Select id={isMobile ? 'drawer-semester' : 'semester'} value={semester?.id ?? ''} onChange={event => {
            setContext({ yearId: year?.id, semesterId: event.target.value })
            if (current === 'course') go('overview')
          }}>
            {!semester && <option value="">Select semester</option>}{semesters.map(row => <option value={row.id} key={row.id}>{row.name}</option>)}
          </Select><IconButton icon={Plus} label="Add semester" disabled={!year} onClick={() => openDialog('semester')} /></div>
        </div>
        <div className="courses-sidebar">
          <div className="courses-sidebar-head"><span className="sidebar-label">Courses</span><IconButton icon={Plus} label="Add course" disabled={!semester} onClick={() => openDialog('course')} /></div>
          <button type="button" className="nav-item all-courses-nav" onClick={() => go('overview')}><LayoutDashboard size={16} />All courses</button>
          {courses.map(row => <button type="button" key={row.id} className="nav-item side-course" title={row.name} aria-current={current === 'course' && course?.id === row.id ? 'page' : undefined}
            onClick={() => openCourse(row)}><span className="course-dot" style={{ '--course': row.accentColor } as CSSProperties} /><span>{row.code} · {row.name}</span></button>)}
        </div>
        {(year || semester) && <div className="academic-delete">
          {year && <IconButton icon={Trash2} label="Delete current year" onClick={() => { setDrawer(false); setRemove({ kind: 'year', id: year.id, name: year.name }) }} />}
          {semester && <IconButton icon={Trash2} label="Delete current semester" onClick={() => { setDrawer(false); setRemove({ kind: 'semester', id: semester.id, name: semester.name }) }} />}
        </div>}
      </div>}
      <div className="sidebar-bottom">
        <button type="button" className="nav-item" aria-label="Settings" title="Settings" onClick={() => openDialog('settings')}>
          <Cloud size={17} aria-hidden="true" /><span>Settings</span>
        </button>
        <button type="button" className="nav-item" aria-label={light ? 'Switch to Dark Slate' : 'Switch to Warm Paper Light'} title={light ? 'Dark Slate' : 'Warm Paper Light'} onClick={() => setLight(!light)}>
          {light ? <Sun size={17} /> : <Moon size={17} />}<span>{light ? 'Warm Paper Light' : 'Dark Slate'}</span>
        </button>
      </div>
    </>
  }

  return <div className={collapsed ? 'app-shell sidebar-collapsed' : 'app-shell'}>
    <a className="skip-link" href="#main-content">Skip to content</a>
    <aside className="desktop-sidebar">{sidebar(collapsed)}</aside>
    <div className="workspace">
      <header className="utility">
        <div className="utility-leading">
          <Sheet open={drawer} onOpenChange={setDrawer}>
            <SheetTrigger asChild><Button type="button" variant="ghost" size="icon" className="mobile-toggle" aria-label="Open navigation"><Menu /></Button></SheetTrigger>
            <SheetContent side="left" className="mobile-sidebar">
              <SheetTitle className="sr-only">Workspace navigation</SheetTitle><SheetDescription className="sr-only">Choose a view, academic year, semester, or course.</SheetDescription>
              {sidebar(false, true)}
            </SheetContent>
          </Sheet>
          <span className="mobile-wordmark">Zik<span>Read</span></span>
          {collapsed && <IconButton className="expand-sidebar" icon={PanelLeftOpen} label="Expand sidebar" onClick={() => setCollapsed(false)} />}
          <div className="breadcrumb"><span>Workspace</span><ChevronRight size={13} /><strong>{course && current === 'course' ? course.code : activeNav?.label}</strong></div>
        </div>
        <div className="utility-actions">
          <Button variant="outline" className="search-trigger" aria-label="Quick search" onClick={() => setDialog('search')}><Search /><span>Quick search</span><kbd>Ctrl K</kbd></Button>
          <MiniTimer />
          <div className="storage" role="status" title={online ? 'Saved on this device' : 'Offline. Changes are saved on this device.'} aria-label={online ? 'Local storage available' : 'Offline. Local storage available'}>
            {online ? <Database size={15} /> : <WifiOff size={15} />}<span>{online ? 'Local' : 'Offline'}</span>
          </div>
          <IconButton icon={Settings2} label="Grade scale settings" onClick={() => setDialog('scale')} />
        </div>
      </header>
      <main id="main-content" className="main-content" tabIndex={-1}>
        {current === 'overview' ? <Overview year={year} semester={semester} courses={courses} assessments={assessments} assignments={assignments}
          sessions={data.sessions.filter(row => row.courseId === null || courseIds.has(row.courseId))}
          openCourse={openCourse} onAdd={add} onExample={!data.years.length ? () => setDialog('example') : undefined}
          onSimulator={() => go('simulator')} onAssignments={() => go('assignments')} onTimer={() => go('focus')} /> : <>
          <div className="page-title">
            <div>{(current === 'course' || (year && semester)) && <div className="hero-context">{current === 'course' ? course?.code : `${year?.name} · ${semester?.name}`}</div>}
              <h1>{current === 'course' ? course?.name : activeNav?.label}</h1>
              {current === 'course' && <p>{course?.creditHours} credit hours · Target {course?.targetGrade}</p>}</div>
            {current === 'course' && course && <div className="inline-actions">
              <Button variant="outline" onClick={() => setDialog('editCourse')}>Edit course</Button>
              <IconButton icon={Trash2} label="Delete course" onClick={() => setRemove({ kind: 'course', id: course.id, name: course.name })} />
            </div>}
          </div>
          {current === 'course' && course && <CourseGrades key={course.id} course={course} bands={data.bands} rows={assessments.filter(row => row.courseId === course.id)} />}
          {current === 'simulator' && <Simulator key={semester?.id} courses={courses} rows={assessments} bands={data.bands} />}
          {current === 'timetable' && <Timetable key={semester?.id} courses={courses} entries={data.timetable.filter(row => courseIds.has(row.courseId))} />}
          {current === 'assignments' && <Assignments key={semester?.id} courses={courses} assignments={assignments} />}
          <Suspense fallback={<p role="status">Loading…</p>}>
            {current === 'notebooks' && <DocumentLibrary key="notebook" docKind="notebook" />}
            {current === 'exercises' && <DocumentLibrary key="exercise" docKind="exercise" />}
            {current === 'srs' && <DeckLibrary data={data} initialCourse={course?.id ?? courses[0]?.id} />}
            {current === 'memorize' && <MemorizeLibrary data={data} initialCourse={course?.id ?? courses[0]?.id} />}
          </Suspense>
          {current === 'focus' && <Pomodoro courses={data.courses} sessions={data.sessions} />}
        </>}
      </main>
    </div>
    {dialog === 'settings' && <Modal title="Settings" description="Manage cloud sync and workspace preferences." close={() => setDialog(null)}>
      <h3>Sync Status</h3><SyncSettings />
      <div className="teacher-controls">
        <Button variant="outline" onClick={() => setDialog('notes')}>Workspace notes</Button>
        <Button variant="outline" onClick={() => setDialog('scale')}>Grade scale settings</Button>
      </div>
    </Modal>}
    {dialog === 'notes' && <Modal title="Workspace notes" description="Notes are saved here as you type and merge when cloud sync connects." close={() => setDialog('settings')}>
      <CollaborativeNotes />
    </Modal>}
    {dialog === 'scale' && <GradeScaleModal bands={data.bands} close={() => setDialog(null)} />}
    {dialog === 'search' && <SearchModal data={data} close={() => setDialog(null)} openCourse={openCourse} go={go}
      openAssignment={assignmentId => {
        const selected = data.assignments.find(row => row.id === assignmentId)
        const parentCourse = data.courses.find(row => row.id === selected?.courseId)
        const parent = data.semesters.find(row => row.id === parentCourse?.semesterId)
        setContext({ yearId: parent?.yearId, semesterId: parent?.id, courseId: parentCourse?.id })
        go('assignments')
      }}
    />}
    {dialog === 'year' && <Modal title="Add academic year" description="Group semesters under an academic year." close={() => setDialog(null)}>
      <SaveForm action="Add year" close={() => setDialog(null)} onSave={async fields => {
        const id = newId()
        await db.academic_years.add({ id, name: requiredText(fields, 'name', 'a year name') })
        setContext({ yearId: id })
        go('overview')
      }}><Field label="Year name"><Input name="name" required maxLength={100} placeholder="2026 / 2027…" /></Field></SaveForm>
    </Modal>}
    {dialog === 'semester' && year && <Modal title="Add semester" description={`Create a semester in ${year.name}.`} close={() => setDialog(null)}>
      <SaveForm action="Add semester" close={() => setDialog(null)} onSave={async fields => {
        const id = newId()
        await db.createSemester({ id, yearId: year.id, name: requiredText(fields, 'name', 'a semester name') })
        setContext({ yearId: year.id, semesterId: id })
        go('overview')
      }}><Field label="Semester name"><Input name="name" required maxLength={100} placeholder="Semester 1…" /></Field></SaveForm>
    </Modal>}
    {(dialog === 'course' || dialog === 'editCourse') && semester && <CourseModal semesterId={semester.id} bands={data.bands}
      course={dialog === 'editCourse' ? course : undefined} saved={row => {
        setContext({ yearId: year?.id, semesterId: semester.id, courseId: row.id })
        go('course')
      }} close={() => setDialog(null)} />}
    {dialog === 'example' && <Modal title="Load example semester?" description="Add four example courses, sample marks, class meetings, and assignments to this device." close={() => setDialog(null)}>
      <SaveForm action="Load example" close={() => setDialog(null)} onSave={async () => { setContext(await addExampleSemester()); go('overview') }} />
    </Modal>}
    {remove && <Modal title={`Delete ${remove.name}?`} description="Courses in this selection and their marks, assignments, timetable entries, and tagged sessions will be deleted." close={() => setRemove(null)}>
      <SaveForm action={`Delete ${remove.kind}`} destructive close={() => setRemove(null)} onSave={async () => {
        await db.deleteAcademicContext(remove.kind, remove.id)
        if (remove.kind === 'year') setContext({})
        if (remove.kind === 'semester') setContext({ yearId: year?.id })
        if (remove.kind === 'course') setContext({ yearId: year?.id, semesterId: semester?.id })
        go('overview')
      }} />
    </Modal>}
  </div>
}

function CourseModal({ semesterId, course, bands, saved, close }: {
  semesterId: string; course?: Course; bands: Workspace['bands']; saved: (row: Course) => void; close: () => void
}) {
  return <Modal title={course ? 'Edit course' : 'Add course'} description="Set the course details and the letter grade you’re working toward." close={close}>
    <SaveForm action={course ? 'Save course' : 'Add course'} close={close} onSave={async data => {
      const row = { id: course?.id ?? newId(), semesterId, code: requiredText(data, 'code', 'a course code'),
        name: requiredText(data, 'name', 'a course name'), creditHours: Number(data.get('credits')),
        accentColor: formText(data, 'color'), targetGrade: formText(data, 'target') }
      if (course) {
        if (!await db.courses.update(course.id, row)) throw new Error('This course was removed.')
      } else await db.createCourse(row)
      saved(row)
    }}>
      <Field label="Code"><Input name="code" required defaultValue={course?.code} maxLength={30} spellCheck={false} placeholder="CS 301…" /></Field>
      <Field label="Name"><Input name="name" required defaultValue={course?.name} maxLength={120} placeholder="Data Structures…" /></Field>
      <div className="input-grid">
        <Field label="Credit hours"><Input name="credits" required type="number" defaultValue={course?.creditHours ?? 3} min="0" step="1" /></Field>
        <Field label="Accent color"><Input name="color" className="accent-input" type="color" defaultValue={course?.accentColor ?? '#62ddbd'} /></Field>
        <Field label="Target grade"><Select name="target" defaultValue={course?.targetGrade ?? bands[0].letter}>
          {course && !bands.some(band => band.letter === course.targetGrade) && <option value={course.targetGrade}>{course.targetGrade}</option>}
          {bands.map(band => <option key={band.letter} value={band.letter}>{band.letter}</option>)}
        </Select></Field>
      </div>
    </SaveForm>
  </Modal>
}

function SearchModal({ data, close, openCourse, go, openAssignment }: {
  data: Workspace; close: () => void; openCourse: (row: Course) => void; go: (view: View) => void; openAssignment: (id: string) => void
}) {
  const [query, setQuery] = useState('')
  const items = [
    ...navigation.map(item => ({ id: item.id, label: item.label, detail: 'View', icon: item.icon, open: () => go(item.id) })),
    ...data.courses.map(row => ({ id: row.id, label: `${row.code} · ${row.name}`, detail: 'Course', icon: GraduationCap, open: () => openCourse(row) })),
    ...data.assignments.map(row => ({ id: row.id, label: row.name, detail: 'Assignment', icon: ClipboardList, open: () => openAssignment(row.id) })),
  ].filter(item => item.label.toLowerCase().includes(query.trim().toLowerCase())).slice(0, 15)
  function open(item: typeof items[number]) { item.open(); close() }
  return <Modal title="Quick search" description="Find a view, course, or assignment." close={close}>
    <Input aria-label="Search workspace" placeholder="Search your workspace…" value={query} onChange={e => setQuery(e.target.value)}
      onKeyDown={e => { if (e.key === 'Enter' && items[0]) open(items[0]) }} />
    <div className="search-results">{items.map(item => <button type="button" key={item.id} onClick={() => open(item)}>
      <item.icon size={17} /><span>{item.label}</span><small>{item.detail}</small></button>)}
      {!items.length && <p className="quiet">No matches found.</p>}
    </div>
  </Modal>
}
