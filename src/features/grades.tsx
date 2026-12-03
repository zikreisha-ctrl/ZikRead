import { useState, type CSSProperties } from 'react'
import { ArrowDown, ArrowUp, Calculator, ChartNoAxesCombined, Plus, Sparkles, Target, Trash2 } from 'lucide-react'
import { db, newId } from '@/db/dexie'
import type { Assessment, Course, GradeBand } from '@/types/domain'
import { assessmentProgress, DEFAULT_SCALE, finalTargets, formatNumber, gradeFor, projectGpa, solveFinals, validateScale, validWeight } from '@/lib/grades'
import { Empty, Field, IconButton, Modal, Notice, requiredText, SaveForm, Select } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Slider } from '@/components/ui/slider'

export function GradeScaleModal({ bands, close }: { bands: GradeBand[]; close: () => void }) {
  const [draft, setDraft] = useState(bands.map((band, id) => ({ ...band, id: String(id) })))
  function update(id: string, patch: Partial<GradeBand>) {
    setDraft(rows => rows.map(row => row.id === id ? { ...row, ...patch } : row))
  }
  function move(index: number, direction: number) {
    const rows = [...draft]
    ;[rows[index], rows[index + direction]] = [rows[index + direction], rows[index]]
    setDraft(rows)
  }
  return <Modal title="University grade scale" description="Set the minimum percentage and grade points for each letter." close={close} wide>
    <SaveForm close={close} onSave={async () => {
      const next = draft.map(({ letter, minPct, points }) => ({ letter: letter.trim(), minPct, points }))
      const error = validateScale(next)
      if (error) throw new Error(error)
      await db.grade_scales.put({ id: 'university', bands: next })
    }}>
      <div className="scale-grid">
        <b>Letter</b><b>Min. %</b><b>Points</b><span />
        {draft.map((band, index) => <div className="scale-row" key={band.id}>
          <Input required aria-label={`Letter ${index + 1}`} value={band.letter} maxLength={12} onChange={e => update(band.id, { letter: e.target.value })} />
          <Input required aria-label={`Minimum percent ${index + 1}`} type="number" min="0" max="100" step="0.01" value={Number.isNaN(band.minPct) ? '' : band.minPct} onChange={e => update(band.id, { minPct: e.target.valueAsNumber })} />
          <Input required aria-label={`Grade points ${index + 1}`} type="number" min="0" max="4" step="0.01" value={Number.isNaN(band.points) ? '' : band.points} onChange={e => update(band.id, { points: e.target.valueAsNumber })} />
          <div className="row-actions">
            <IconButton icon={ArrowUp} label={`Move grade ${index + 1} up`} onClick={() => move(index, -1)} disabled={index === 0} />
            <IconButton icon={ArrowDown} label={`Move grade ${index + 1} down`} onClick={() => move(index, 1)} disabled={index === draft.length - 1} />
            <IconButton icon={Trash2} label={`Remove grade ${index + 1}`} onClick={() => setDraft(rows => rows.filter(row => row.id !== band.id))} />
          </div>
        </div>)}
      </div>
      <div className="inline-actions">
        <Button type="button" variant="outline" onClick={() => setDraft(rows => [...rows, { id: newId(), letter: '', minPct: 0, points: 0 }])}><Plus />Add grade</Button>
        <Button type="button" variant="ghost" onClick={() => setDraft(DEFAULT_SCALE.map((band, id) => ({ ...band, id: String(id) })))}>Restore defaults</Button>
      </div>
    </SaveForm>
  </Modal>
}

function EditableCell({ label, value, onSave, numeric = false, nullable = false }: {
  label: string; value: string | number | null; onSave: (value: string) => Promise<void>; numeric?: boolean; nullable?: boolean
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const [error, setError] = useState('')
  async function commit() {
    if (draft === null) return
    if (draft.trim() === String(value ?? '')) {
      setDraft(null)
      setError('')
      return
    }
    try {
      if (!draft.trim() && !nullable) throw new Error('Enter a value.')
      await onSave(draft.trim())
      setDraft(null)
      setError('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to save.')
    }
  }
  return <>
    <Input aria-label={label} aria-invalid={!!error} value={draft ?? value ?? ''} placeholder={nullable ? '—' : undefined}
      type={numeric ? 'number' : 'text'} min={numeric ? 0 : undefined} step={numeric ? 'any' : undefined}
      onChange={e => { setDraft(e.target.value); setError('') }} onBlur={() => void commit()}
      onKeyDown={e => {
        if (e.key === 'Enter') e.currentTarget.blur()
        if (e.key === 'Escape') { setDraft(null); setError('') }
      }} />
    {error && <small className="cell-error" role="status">{error}</small>}
  </>
}

export function CourseGrades({ course, rows, bands }: { course: Course; rows: Assessment[]; bands: GradeBand[] }) {
  const [modal, setModal] = useState<'new' | Assessment | null>(null)
  const [error, setError] = useState('')
  const progress = assessmentProgress(rows)
  async function update(id: string, patch: Partial<Assessment>) {
    await db.transaction('rw', db.assessments, async () => {
      const row = await db.assessments.get(id)
      if (!row) throw new Error('This assessment was removed.')
      const next = { ...row, ...patch }
      if (!Number.isFinite(next.weightPct) || next.weightPct < 0 || next.weightPct > 100) throw new Error('Use a weight from 0–100.')
      if (!Number.isFinite(next.max) || next.max < 0) throw new Error('Enter a nonnegative maximum.')
      if (next.earned !== null && (!Number.isFinite(next.earned) || next.earned < 0 || next.earned > next.max)) {
        throw new Error('Earned marks must be between 0 and the maximum.')
      }
      await db.assessments.update(id, patch)
    })
  }
  return <>
    <div className="metric-grid two-metrics">
      <div className="panel metric"><span className="stat-icon"><ChartNoAxesCombined size={19} /></span><span>Current carry mark earned</span><strong>{formatNumber(progress.carry)}<small> pts</small></strong></div>
      <div className="panel metric"><span className="stat-icon lavender"><Target size={19} /></span><span>Max possible total</span><strong>{formatNumber(progress.possible)}<small> / 100</small></strong></div>
    </div>
    <section className="panel">
      <div className="section-head"><div><h2>Assessments</h2><p>Edit marks directly. Leave earned marks blank until graded.</p></div>
        <Button onClick={() => setModal('new')}><Plus />Assessment</Button></div>
      {!validWeight(progress.weight) && <Notice>Weights total {formatNumber(progress.weight)}%. They must add up to 100%.</Notice>}
      {error && <Notice>{error}</Notice>}
      {rows.length ? <div className="table-scroll" tabIndex={0} role="region" aria-label="Assessment table"><table>
        <thead><tr><th>Assessment</th><th>Type</th><th>Weight %</th><th>Earned</th><th>Max</th><th><span className="sr-only">Actions</span></th></tr></thead>
        <tbody>{rows.map(row => <tr key={row.id}>
          <td><EditableCell label={`${row.name} name`} value={row.name} onSave={value => update(row.id, { name: value })} /></td>
          <td><Select aria-label={`${row.name} type`} value={row.kind} onChange={e => {
            const kind = e.target.value as Assessment['kind']
            void update(row.id, { kind }).then(() => setError('')).catch(cause => setError(cause.message))
          }}><option value="carry">Carry Mark</option><option value="final">Final Exam</option></Select></td>
          <td><EditableCell label={`${row.name} weight`} value={row.weightPct} numeric onSave={value => update(row.id, { weightPct: Number(value) })} /></td>
          <td><EditableCell label={`${row.name} earned`} value={row.earned} numeric nullable onSave={value => update(row.id, { earned: value === '' ? null : Number(value) })} /></td>
          <td><EditableCell label={`${row.name} max`} value={row.max} numeric onSave={value => update(row.id, { max: Number(value) })} /></td>
          <td><IconButton icon={Trash2} label={`Delete ${row.name}`} onClick={() => setModal(row)} /></td>
        </tr>)}</tbody>
      </table></div> : <Empty icon={Calculator} title="No assessments yet">Add coursework and final exams to calculate your grade targets.</Empty>}
    </section>
    <section className="panel">
      <div className="section-head"><div><h2>Final Exam Target Matrix</h2><p>Minimum score on remaining final exams, using marks recorded so far.</p></div></div>
      {progress.finals.length > 1 && <p className="quiet">Apply the required percentage to each remaining exam. Raw marks show the combined equivalent across those exams.</p>}
      <div className="table-scroll" tabIndex={0} role="region" aria-label="Final exam targets"><table>
        <thead><tr><th>Grade</th><th>Cutoff</th><th>Final exam</th><th>Raw score</th><th>Status</th></tr></thead>
        <tbody>{finalTargets(progress, bands).map(row => <tr key={row.letter} className={row.letter === course.targetGrade ? 'target-row' : ''}>
          <th>{row.letter}{row.letter === course.targetGrade && <span className="sr-only"> (course target)</span>}</th><td>{row.minPct}%</td>
          <td title={row.percent?.toString()}>{row.percent === null ? '—' : `${formatNumber(row.percent, 4)}%`}</td>
          <td title={row.raw?.toString()}>{row.raw === null ? '—' : `${formatNumber(row.raw, 4)} / ${formatNumber(progress.finalMax)}`}</td>
          <td><Badge className={row.status === 'Unreachable' ? 'tag-red' : row.status === 'High Push' ? 'tag-amber' : 'tag-green'}>{row.status}</Badge></td>
        </tr>)}</tbody>
      </table></div>
    </section>
    {modal === 'new' && <Modal title="Add assessment" description="Set the points and weight for this assessment." close={() => setModal(null)}>
      <SaveForm close={() => setModal(null)} action="Add assessment" onSave={async data => {
        const max = Number(data.get('max'))
        const earned = data.get('earned') === '' ? null : Number(data.get('earned'))
        if (earned !== null && earned > max) throw new Error('Earned marks must be between 0 and the maximum.')
        await db.addCourseItem(db.assessments, { id: newId(), courseId: course.id, name: requiredText(data, 'name', 'a name'),
          kind: data.get('kind') === 'final' ? 'final' : 'carry', weightPct: Number(data.get('weight')), max, earned })
      }}>
        <Field label="Name"><Input name="name" required maxLength={120} placeholder="Midterm exam…" /></Field>
        <Field label="Type"><Select name="kind"><option value="carry">Carry Mark</option><option value="final">Final Exam</option></Select></Field>
        <div className="input-grid">
          <Field label="Weight %"><Input name="weight" type="number" required min="0" max="100" step="any" /></Field>
          <Field label="Earned"><Input name="earned" type="number" min="0" step="any" /></Field>
          <Field label="Maximum"><Input name="max" type="number" required min="0" step="any" defaultValue="100" /></Field>
        </div>
      </SaveForm>
    </Modal>}
    {modal && modal !== 'new' && <Modal title={`Delete ${modal.name}?`} description="This assessment and its recorded marks will be removed." close={() => setModal(null)}>
      <SaveForm action="Delete assessment" destructive close={() => setModal(null)} onSave={() => db.assessments.delete(modal.id)} />
    </Modal>}
  </>
}

export function Simulator({ courses, rows, bands }: { courses: Course[]; rows: Assessment[]; bands: GradeBand[] }) {
  const [prior, setPrior] = useState('0')
  const [credits, setCredits] = useState('0')
  const [target, setTarget] = useState('3.50')
  const [scores, setScores] = useState<Record<string, number>>({})
  const [result, setResult] = useState('')
  const inputsValid = [prior, credits, target].every(value => value.trim()) && Number(prior) >= 0 && Number(prior) <= 4 &&
    Number(target) >= 0 && Number(target) <= 4 && Number(credits) >= 0 && Number.isInteger(Number(credits))
  const model = courses.map(course => ({ course, progress: assessmentProgress(rows.filter(row => row.courseId === course.id)) }))
  const gpa = inputsValid ? projectGpa(model, scores, bands, Number(prior), Number(credits)) : null
  const hasInvalidWeights = model.some(row => !validWeight(row.progress.weight))
  function solve() {
    const solution = solveFinals(model, bands, Number(prior), Number(credits), Number(target))
    if (!solution) { setResult('This target is out of reach even with full marks on every remaining final.'); return }
    setScores(solution)
    setResult('Minimum combined final percentages applied.')
  }
  return <>
    <div className="metric-grid two-metrics">
      <div className="panel metric"><span className="stat-icon"><ChartNoAxesCombined size={19} /></span><span>Projected semester GPA</span><strong>{gpa?.semester?.toFixed(2) ?? '—'}</strong></div>
      <div className="panel metric"><span className="stat-icon lavender"><Target size={19} /></span><span>Projected cumulative CGPA</span><strong>{gpa?.cumulative?.toFixed(2) ?? '—'}</strong></div>
    </div>
    <section className="panel">
      <div className="section-head"><div><h2>CGPA Target Simulator</h2><p>Use prior credits and what-if final marks to plan for your cumulative target.</p></div></div>
      <div className="input-grid">
        <Field label="Prior CGPA"><Input type="number" min="0" max="4" step="0.01" value={prior} onChange={e => { setPrior(e.target.value); setResult('') }} /></Field>
        <Field label="Prior completed credits"><Input type="number" min="0" step="1" value={credits} onChange={e => { setCredits(e.target.value); setResult('') }} /></Field>
        <Field label="Target cumulative CGPA"><Input type="number" min="0" max="4" step="0.01" value={target} onChange={e => { setTarget(e.target.value); setResult('') }} /></Field>
      </div>
      {!inputsValid && <Notice>Enter GPAs from 0 to 4 and a whole number of completed credits.</Notice>}
      {hasInvalidWeights && <Notice>Projections are provisional. Set each course’s assessment weights to 100% to auto-solve.</Notice>}
      <div className="sim-scores">
        {model.map(({ course, progress }) => {
          const score = scores[course.id] ?? 0
          const grade = gradeFor(progress.base + score * progress.finalWeight / 100, bands)
          return <div className="sim-row" key={course.id}>
            <div className="course-ident"><span style={{ '--course': course.accentColor } as CSSProperties} className="course-dot" /><div><b>{course.code}</b><small>{course.name} · {course.creditHours} credits</small></div></div>
            <div className="slider-cell"><label id={`slider-${course.id}`}>{progress.finalWeight ? `What-if final · ${formatNumber(score, 4)}%` : 'No remaining weighted final'}</label>
              <Slider aria-labelledby={`slider-${course.id}`} thumbLabel={`What-if final for ${course.code}`} max={100} step={0.1} value={[score]} disabled={!progress.finalWeight}
                onValueChange={([percent]) => { setScores(previous => ({ ...previous, [course.id]: percent })); setResult('') }} />
            </div><Badge className="tag-green">{grade?.letter ?? '—'}</Badge>
          </div>
        })}
      </div>
      {!courses.length && <Empty icon={Target} title="No semester courses">Add a course to model its impact on your semester GPA.</Empty>}
      <div className="inline-actions">
        <Button disabled={!inputsValid || !courses.length || hasInvalidWeights} onClick={solve}><Sparkles />Auto-Solve Needed Finals</Button>
        <Button variant="ghost" onClick={() => { setScores({}); setResult('') }}>Reset scores</Button>
      </div>
      {result && <p className="sim-result" role="status">{result}</p>}
    </section>
  </>
}
