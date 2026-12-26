import { useState, type CSSProperties } from 'react'
import {
  ArrowDown,
  ArrowUp,
  Calculator,
  Plus,
  RowsPlusBottom,
  SlidersHorizontal,
  Sparkle,
  Target,
  Trash,
} from '@phosphor-icons/react'
import { db, newId } from '@/db/dexie'
import type { Assessment, Course, GradeBand } from '@/types/domain'
import {
  assessmentProgress,
  DEFAULT_SCALE,
  finalTargets,
  formatNumber,
  gradeFor,
  projectGpa,
  solveFinals,
  validateScale,
  validWeight,
} from '@/lib/grades'
import { courseColor } from '@/theme/course-color'
import { Empty, Field, IconButton, Modal, Notice, requiredText, SaveForm, Select } from '@/components/shared'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Progress } from '@/components/ui/progress'
import { Slider } from '@/components/ui/slider'
import { Switch } from '@/components/ui/switch'

export function GradeScaleModal({ bands, close }: { bands: GradeBand[]; close: () => void }) {
  const [draft, setDraft] = useState(bands.map((band, id) => ({ ...band, id: String(id) })))
  function update(id: string, patch: Partial<GradeBand>) {
    setDraft(rows => rows.map(row => (row.id === id ? { ...row, ...patch } : row)))
  }
  function move(index: number, direction: number) {
    const rows = [...draft]
    ;[rows[index], rows[index + direction]] = [rows[index + direction], rows[index]]
    setDraft(rows)
  }
  return (
    <Modal
      title="University grade scale"
      description="Set the minimum percentage and grade points for each letter."
      close={close}
      wide
    >
      <SaveForm
        close={close}
        onSave={async () => {
          const next = draft.map(({ letter, minPct, points }) => ({ letter: letter.trim(), minPct, points }))
          const error = validateScale(next)
          if (error) throw new Error(error)
          await db.grade_scales.put({ id: 'university', bands: next })
        }}
      >
        <div className="scale-grid">
          <b>Letter</b>
          <b>Min. %</b>
          <b>Points</b>
          <span />
          {draft.map((band, index) => (
            <div className="scale-row" key={band.id}>
              <Input
                required
                aria-label={`Letter ${index + 1}`}
                value={band.letter}
                maxLength={12}
                onChange={e => update(band.id, { letter: e.target.value })}
              />
              <Input
                required
                aria-label={`Minimum percent ${index + 1}`}
                type="number"
                min="0"
                max="100"
                step="0.01"
                className="font-mono-num text-right"
                value={Number.isNaN(band.minPct) ? '' : band.minPct}
                onChange={e => update(band.id, { minPct: e.target.valueAsNumber })}
              />
              <Input
                required
                aria-label={`Grade points ${index + 1}`}
                type="number"
                min="0"
                max="4"
                step="0.01"
                className="font-mono-num text-right"
                value={Number.isNaN(band.points) ? '' : band.points}
                onChange={e => update(band.id, { points: e.target.valueAsNumber })}
              />
              <div className="row-actions">
                <IconButton icon={ArrowUp} label={`Move grade ${index + 1} up`} onClick={() => move(index, -1)} disabled={index === 0} />
                <IconButton icon={ArrowDown} label={`Move grade ${index + 1} down`} onClick={() => move(index, 1)} disabled={index === draft.length - 1} />
                <IconButton icon={Trash} label={`Remove grade ${index + 1}`} onClick={() => setDraft(rows => rows.filter(row => row.id !== band.id))} />
              </div>
            </div>
          ))}
        </div>
        <div className="inline-actions">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => setDraft(rows => [...rows, { id: newId(), letter: '', minPct: 0, points: 0 }])}
          >
            <Plus size={14} weight="regular" aria-hidden="true" /> Add grade
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setDraft(DEFAULT_SCALE.map((band, id) => ({ ...band, id: String(id) })))}
          >
            Restore defaults
          </Button>
        </div>
      </SaveForm>
    </Modal>
  )
}

function EditableCell({
  label,
  value,
  onSave,
  numeric = false,
  nullable = false,
}: {
  label: string
  value: string | number | null
  onSave: (value: string) => Promise<void>
  numeric?: boolean
  nullable?: boolean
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
  return (
    <div className="inline-flex w-full flex-col">
      <Input
        aria-label={label}
        aria-invalid={!!error}
        value={draft ?? value ?? ''}
        placeholder={nullable ? '—' : undefined}
        type={numeric ? 'number' : 'text'}
        min={numeric ? 0 : undefined}
        step={numeric ? 'any' : undefined}
        className={
          numeric
            ? 'h-8 border-transparent font-mono-num text-right hover:border-hairline focus-visible:border-accent'
            : 'h-8 border-transparent hover:border-hairline focus-visible:border-accent'
        }
        onChange={e => {
          setDraft(e.target.value)
          setError('')
        }}
        onBlur={() => void commit()}
        onKeyDown={e => {
          if (e.key === 'Enter') e.currentTarget.blur()
          if (e.key === 'Escape') {
            setDraft(null)
            setError('')
          }
        }}
      />
      {error && (
        <small className="cell-error" role="status">
          {error}
        </small>
      )}
    </div>
  )
}

export function CourseGrades({ course, rows, bands }: { course: Course; rows: Assessment[]; bands: GradeBand[] }) {
  const [modal, setModal] = useState<'new' | Assessment | null>(null)
  const [error, setError] = useState('')
  const progress = assessmentProgress(rows)
  const carryWeight = rows.filter(r => r.kind === 'carry').reduce((sum, r) => sum + r.weightPct, 0)
  const carryPct = carryWeight > 0 ? Math.min(100, (progress.carry / carryWeight) * 100) : 0

  async function update(id: string, patch: Partial<Assessment>) {
    await db.transaction('rw', db.assessments, async () => {
      const row = await db.assessments.get(id)
      if (!row) throw new Error('This assessment was removed.')
      const next = { ...row, ...patch }
      if (!Number.isFinite(next.weightPct) || next.weightPct < 0 || next.weightPct > 100) {
        throw new Error('Use a weight from 0–100.')
      }
      if (!Number.isFinite(next.max) || next.max < 0) {
        throw new Error('Enter a nonnegative maximum.')
      }
      if (next.earned !== null && (!Number.isFinite(next.earned) || next.earned < 0 || next.earned > next.max)) {
        throw new Error('Earned marks must be between 0 and the maximum.')
      }
      await db.assessments.update(id, patch)
    })
  }

  return (
    <div className="flex flex-col gap-8">
      {/* Course progress summary — quiet hairline bar */}
      <section className="flex flex-col gap-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
          <div className="flex items-center gap-2">
            <span className="course-dot" style={{ '--course': courseColor(course.id) } as CSSProperties} />
            <span className="font-medium text-ink">Carry marks earned</span>
            <span className="font-mono-num text-xs text-ink-muted">
              {formatNumber(progress.carry)} / {formatNumber(carryWeight)} ({formatNumber(carryPct, 1)}%)
            </span>
          </div>
          <span className="font-mono-num text-xs text-ink-muted">
            Max possible: {formatNumber(progress.possible)} / 100
          </span>
        </div>
        <Progress aria-label={`${course.code} carry progress`} value={carryPct} className="h-0.5" />
      </section>

      {/* Assessments table */}
      <section className="flex flex-col gap-3">
        <div className="section-head">
          <div>
            <h2>Assessments</h2>
            <p>Click any cell to edit inline. Press Enter to save or Esc to cancel.</p>
          </div>
          <Button variant="primary" size="sm" onClick={() => setModal('new')}>
            <Plus size={14} weight="regular" aria-hidden="true" /> Assessment
          </Button>
        </div>

        {!validWeight(progress.weight) && (
          <Notice>Weights total {formatNumber(progress.weight)}%. They must add up to 100%.</Notice>
        )}
        {error && <Notice>{error}</Notice>}

        {rows.length ? (
          <div className="table-scroll" tabIndex={0} role="region" aria-label="Assessment table">
            <table className="responsive-table">
              <thead>
                <tr>
                  <th>Assessment</th>
                  <th>Type</th>
                  <th className="num-col">Weight %</th>
                  <th className="num-col">Earned</th>
                  <th className="num-col">Max</th>
                  <th className="num-col">Contribution</th>
                  <th>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map(row => {
                  const contribution =
                    row.max > 0 && row.earned !== null
                      ? Math.min(1, Math.max(0, row.earned / row.max)) * row.weightPct
                      : null
                  return (
                    <tr key={row.id}>
                      <td data-label="Assessment">
                        <EditableCell
                          label={`${row.name} name`}
                          value={row.name}
                          onSave={value => update(row.id, { name: value })}
                        />
                      </td>
                      <td data-label="Type">
                        <Select
                          variant="underline"
                          aria-label={`${row.name} type`}
                          value={row.kind}
                          onChange={e => {
                            const kind = e.target.value as Assessment['kind']
                            void update(row.id, { kind })
                              .then(() => setError(''))
                              .catch(cause => setError(cause.message))
                          }}
                        >
                          <option value="carry">Carry Mark</option>
                          <option value="final">Final Exam</option>
                        </Select>
                      </td>
                      <td data-label="Weight %" className="num-col">
                        <EditableCell
                          label={`${row.name} weight`}
                          value={row.weightPct}
                          numeric
                          onSave={value => update(row.id, { weightPct: Number(value) })}
                        />
                      </td>
                      <td data-label="Earned" className="num-col">
                        <EditableCell
                          label={`${row.name} earned`}
                          value={row.earned}
                          numeric
                          nullable
                          onSave={value => update(row.id, { earned: value === '' ? null : Number(value) })}
                        />
                      </td>
                      <td data-label="Max" className="num-col">
                        <EditableCell
                          label={`${row.name} max`}
                          value={row.max}
                          numeric
                          onSave={value => update(row.id, { max: Number(value) })}
                        />
                      </td>
                      <td data-label="Contribution" className="num-col text-ink-muted">
                        {contribution === null ? '—' : `${formatNumber(contribution)}%`}
                      </td>
                      <td data-label="Actions" className="text-right">
                        <IconButton icon={Trash} label={`Delete ${row.name}`} onClick={() => setModal(row)} />
                      </td>
                    </tr>
                  )
                })}
              </tbody>
              <tfoot>
                <tr className="totals-row">
                  <th colSpan={2}>Total</th>
                  <td className="num-col">{formatNumber(progress.weight)}%</td>
                  <td className="num-col" colSpan={2} />
                  <td className="num-col">{formatNumber(progress.base)}%</td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        ) : (
          <Empty icon={Calculator} title="No assessments yet">
            Add coursework and final exams to calculate grade targets.
          </Empty>
        )}
      </section>

      {/* Final Exam Target Matrix */}
      <section className="flex flex-col gap-3">
        <div className="section-head">
          <div>
            <h2>Final exam targets</h2>
            <p>Minimum score needed on remaining finals from recorded marks.</p>
          </div>
        </div>
        {progress.finals.length > 1 && (
          <p className="quiet">
            Apply the required percentage to each remaining exam. Raw marks show the combined equivalent.
          </p>
        )}
        <div className="table-scroll" tabIndex={0} role="region" aria-label="Final exam targets">
          <table className="responsive-table">
            <thead>
              <tr>
                <th>Grade</th>
                <th className="num-col">Cutoff</th>
                <th className="num-col">Final exam</th>
                <th className="num-col">Raw score</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {finalTargets(progress, bands).map(row => {
                const dotColor =
                  row.status === 'Unreachable'
                    ? 'var(--danger)'
                    : row.status === 'High Push'
                      ? 'var(--warn)'
                      : 'var(--accent)'
                return (
                  <tr key={row.letter} className={row.letter === course.targetGrade ? 'target-row' : undefined}>
                    <th data-label="Grade" className="font-medium">
                      {row.letter}
                      {row.letter === course.targetGrade && <span className="sr-only"> (course target)</span>}
                    </th>
                    <td data-label="Cutoff" className="num-col">
                      {row.minPct}%
                    </td>
                    <td data-label="Final exam" className="num-col" title={row.percent?.toString()}>
                      {row.percent === null ? '—' : `${formatNumber(row.percent, 4)}%`}
                    </td>
                    <td data-label="Raw score" className="num-col" title={row.raw?.toString()}>
                      {row.raw === null ? '—' : `${formatNumber(row.raw, 4)} / ${formatNumber(progress.finalMax)}`}
                    </td>
                    <td data-label="Status">
                      <Badge variant="ghost" dotColor={dotColor}>
                        {row.status}
                      </Badge>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </section>

      {modal === 'new' && (
        <Modal title="Add assessment" description="Set the points and weight for this assessment." close={() => setModal(null)}>
          <SaveForm
            close={() => setModal(null)}
            action="Add assessment"
            onSave={async data => {
              const max = Number(data.get('max'))
              const earned = data.get('earned') === '' ? null : Number(data.get('earned'))
              if (earned !== null && earned > max) {
                throw new Error('Earned marks must be between 0 and the maximum.')
              }
              await db.addCourseItem(db.assessments, {
                id: newId(),
                courseId: course.id,
                name: requiredText(data, 'name', 'a name'),
                kind: data.get('kind') === 'final' ? 'final' : 'carry',
                weightPct: Number(data.get('weight')),
                max,
                earned,
              })
            }}
          >
            <Field label="Name">
              <Input name="name" required maxLength={120} placeholder="Midterm exam" />
            </Field>
            <Field label="Type">
              <Select name="kind">
                <option value="carry">Carry Mark</option>
                <option value="final">Final Exam</option>
              </Select>
            </Field>
            <div className="input-grid">
              <Field label="Weight %">
                <Input name="weight" type="number" required min="0" max="100" step="any" />
              </Field>
              <Field label="Earned">
                <Input name="earned" type="number" min="0" step="any" />
              </Field>
              <Field label="Maximum">
                <Input name="max" type="number" required min="0" step="any" defaultValue="100" />
              </Field>
            </div>
          </SaveForm>
        </Modal>
      )}

      {modal && modal !== 'new' && (
        <Modal
          title={`Delete ${modal.name}?`}
          description="This assessment and its recorded marks will be removed."
          close={() => setModal(null)}
        >
          <SaveForm action="Delete assessment" destructive close={() => setModal(null)} onSave={() => db.assessments.delete(modal.id)} />
        </Modal>
      )}
    </div>
  )
}

interface BatchSubjectRow {
  id: string
  code: string
  name: string
  credits: string
  carryPct: string
  finalWeight: string
}

function emptyBatchRow(): BatchSubjectRow {
  return { id: newId(), code: '', name: '', credits: '3', carryPct: '80', finalWeight: '40' }
}

/** Updates a course's carry earned points (out of carryMax) and final weight % directly in Dexie. */
async function saveInlineCourseCarry(courseId: string, carryEarned: number, finalWeightPct: number) {
  const clampedFinal = Math.max(0, Math.min(100, finalWeightPct))
  const carryWeight = Math.max(0, 100 - clampedFinal)
  const clampedEarned = Math.max(0, Math.min(carryWeight, carryEarned))

  await db.transaction('rw', [db.courses, db.assessments], async () => {
    if (!(await db.courses.get(courseId))) throw new Error('This course was removed.')
    const existing = await db.assessments.where('courseId').equals(courseId).toArray()
    const idsToDelete = existing.map(a => a.id)
    if (idsToDelete.length) await db.assessments.bulkDelete(idsToDelete)

    const nextRows: Assessment[] = []
    if (carryWeight > 0) {
      nextRows.push({
        id: newId(),
        courseId,
        name: 'Carry Mark',
        kind: 'carry',
        weightPct: carryWeight,
        earned: Number(clampedEarned.toFixed(2)),
        max: carryWeight,
      })
    }
    if (clampedFinal > 0) {
      nextRows.push({
        id: newId(),
        courseId,
        name: 'Final Exam',
        kind: 'final',
        weightPct: clampedFinal,
        earned: null,
        max: 100,
      })
    }
    if (nextRows.length) await db.assessments.bulkAdd(nextRows)
  })
}

function BatchCoursesModal({
  yearId,
  semesterId,
  defaultTarget,
  onCreated,
  close,
}: {
  yearId?: string
  semesterId?: string
  defaultTarget: string
  onCreated: (context: { yearId: string; semesterId: string }) => void
  close: () => void
}) {
  const [rows, setRows] = useState<BatchSubjectRow[]>(() => [
    emptyBatchRow(),
    emptyBatchRow(),
    emptyBatchRow(),
    emptyBatchRow(),
  ])

  function updateRow(id: string, patch: Partial<BatchSubjectRow>) {
    setRows(prev => prev.map(row => (row.id === id ? { ...row, ...patch } : row)))
  }

  return (
    <Modal
      title="Lump / Add Multiple Subjects"
      description="Enter 4–8 subjects with credits, carry mark %, and final weight %. Blank rows are skipped."
      close={close}
      wide
    >
      <SaveForm
        action="Save all subjects"
        close={close}
        onSave={async () => {
          const filled = rows.filter(r => r.code.trim() || r.name.trim())
          if (!filled.length) throw new Error('Enter at least one subject code or name.')

          for (const [idx, row] of filled.entries()) {
            const credits = Number(row.credits)
            const carryPct = Number(row.carryPct)
            const finalWeight = Number(row.finalWeight)
            if (!Number.isFinite(credits) || credits < 0 || !Number.isInteger(credits)) {
              throw new Error(`Row ${idx + 1}: enter whole-number credits.`)
            }
            if (!Number.isFinite(carryPct) || carryPct < 0 || carryPct > 100) {
              throw new Error(`Row ${idx + 1}: carry mark % must be between 0 and 100.`)
            }
            if (!Number.isFinite(finalWeight) || finalWeight < 0 || finalWeight > 100) {
              throw new Error(`Row ${idx + 1}: final weight % must be between 0 and 100.`)
            }
          }

          let targetYearId = yearId
          let targetSemesterId = semesterId

          await db.transaction('rw', [db.academic_years, db.semesters, db.courses, db.assessments], async () => {
            if (!targetYearId) {
              targetYearId = newId()
              await db.academic_years.add({ id: targetYearId, name: 'Current Year' })
            }
            if (!targetSemesterId) {
              targetSemesterId = newId()
              await db.semesters.add({ id: targetSemesterId, yearId: targetYearId, name: 'Semester 1' })
            }

            const newCourses: Course[] = []
            const newAssessments: Assessment[] = []
            for (const row of filled) {
              const id = newId()
              const code = row.code.trim() || row.name.trim().slice(0, 12).toUpperCase()
              const name = row.name.trim() || row.code.trim()
              const creditHours = Number(row.credits)
              const finalWeight = Number(row.finalWeight)
              const carryWeight = 100 - finalWeight
              const carryEarned = Number(((Number(row.carryPct) / 100) * carryWeight).toFixed(2))

              newCourses.push({
                id,
                semesterId: targetSemesterId!,
                code,
                name,
                creditHours,
                accentColor: '#3D6B59',
                targetGrade: defaultTarget,
              })
              if (carryWeight > 0) {
                newAssessments.push({
                  id: newId(),
                  courseId: id,
                  name: 'Carry Mark',
                  kind: 'carry',
                  weightPct: carryWeight,
                  earned: carryEarned,
                  max: carryWeight,
                })
              }
              if (finalWeight > 0) {
                newAssessments.push({
                  id: newId(),
                  courseId: id,
                  name: 'Final Exam',
                  kind: 'final',
                  weightPct: finalWeight,
                  earned: null,
                  max: 100,
                })
              }
            }
            await db.courses.bulkAdd(newCourses)
            if (newAssessments.length) await db.assessments.bulkAdd(newAssessments)
          })

          onCreated({ yearId: targetYearId!, semesterId: targetSemesterId! })
        }}
      >
        <div className="batch-grid-wrap">
          <div className="batch-grid-head">
            <span>Code</span>
            <span>Subject Name</span>
            <span className="text-right">Cr</span>
            <span className="text-right">Carry %</span>
            <span className="text-right">Final Wt %</span>
            <span />
          </div>
          {rows.map((row, idx) => (
            <div className="batch-grid-row" key={row.id}>
              <Input
                aria-label={`Subject ${idx + 1} code`}
                placeholder={`CS ${301 + idx}`}
                spellCheck={false}
                maxLength={24}
                value={row.code}
                onChange={e => updateRow(row.id, { code: e.target.value })}
              />
              <Input
                aria-label={`Subject ${idx + 1} name`}
                placeholder="Subject name"
                maxLength={100}
                value={row.name}
                onChange={e => updateRow(row.id, { name: e.target.value })}
              />
              <Input
                aria-label={`Subject ${idx + 1} credits`}
                type="number"
                min={0}
                max={20}
                step={1}
                className="font-mono-num text-right"
                value={row.credits}
                onChange={e => updateRow(row.id, { credits: e.target.value })}
              />
              <Input
                aria-label={`Subject ${idx + 1} carry mark percent`}
                type="number"
                min={0}
                max={100}
                step="any"
                className="font-mono-num text-right"
                value={row.carryPct}
                onChange={e => updateRow(row.id, { carryPct: e.target.value })}
              />
              <Input
                aria-label={`Subject ${idx + 1} final weight percent`}
                type="number"
                min={0}
                max={100}
                step="any"
                className="font-mono-num text-right"
                value={row.finalWeight}
                onChange={e => updateRow(row.id, { finalWeight: e.target.value })}
              />
              <IconButton
                icon={Trash}
                label={`Remove subject row ${idx + 1}`}
                disabled={rows.length <= 1}
                onClick={() => setRows(prev => prev.filter(item => item.id !== row.id))}
              />
            </div>
          ))}
        </div>

        <div className="inline-actions">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={rows.length >= 12}
            onClick={() => setRows(prev => [...prev, emptyBatchRow()])}
          >
            <Plus size={14} weight="regular" aria-hidden="true" /> Add row
          </Button>
          <span className="text-xs text-ink-muted">
            Carry % is your coursework average (e.g. 80% of a 60% carry weight = 48.0 pts).
          </span>
        </div>
      </SaveForm>
    </Modal>
  )
}

function CgpaArcGauge({
  cumulative,
  semester,
  delta,
  bandsCount,
}: {
  cumulative: number | null
  semester: number | null
  delta: number | null
  bandsCount: number
}) {
  const ratio = cumulative !== null ? Math.max(0, Math.min(1, cumulative / 4)) : 0
  const r = 104
  const cx = 130
  const cy = 124
  const arcLength = Math.PI * r
  const dashOffset = arcLength * (1 - ratio)
  const theta = Math.PI * (1 - ratio)
  const tipX = cx + r * Math.cos(theta)
  const tipY = cy - r * Math.sin(theta)

  return (
    <section className="pogo-cgpa-hero" aria-label="Projected CGPA readout">
      <div className="pogo-arc-wrap">
        <svg
          className="pogo-arc-svg"
          viewBox="0 0 260 148"
          role="img"
          aria-label={`Projected CGPA ${cumulative !== null ? cumulative.toFixed(2) : 'unavailable'} out of 4.00`}
        >
          <defs>
            <linearGradient id="pogo-cgpa-arc-grad" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#9EE08E" />
              <stop offset="55%" stopColor="#24CCAA" />
              <stop offset="100%" stopColor="#10B981" />
            </linearGradient>
            <filter id="pogo-arc-glow" x="-20%" y="-20%" width="140%" height="140%">
              <feGaussianBlur stdDeviation="3.5" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          {/* Base semicircular track */}
          <path
            d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`}
            fill="none"
            stroke="var(--hairline-strong)"
            strokeWidth="7"
            strokeLinecap="round"
          />

          {/* Endpoint anchor dots (Pokémon GO CP arc style) */}
          <circle cx={cx - r} cy={cy} r="3.5" fill="var(--hairline-strong)" />
          <circle cx={cx + r} cy={cy} r="3.5" fill="var(--hairline-strong)" />

          {/* Animated glowing mint-to-emerald progress arc */}
          <path
            d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`}
            fill="none"
            stroke="url(#pogo-cgpa-arc-grad)"
            strokeWidth="7.5"
            strokeLinecap="round"
            strokeDasharray={arcLength}
            strokeDashoffset={dashOffset}
            filter="url(#pogo-arc-glow)"
            className="pogo-arc-progress"
          />

          {/* Active tip glowing dot */}
          {cumulative !== null && (
            <g className="pogo-arc-tip">
              <circle cx={tipX} cy={tipY} r="8" fill="#24CCAA" fillOpacity="0.28" />
              <circle cx={tipX} cy={tipY} r="4.5" fill="#FFFFFF" stroke="#1EB89A" strokeWidth="2.5" />
            </g>
          )}
        </svg>

        <div className="pogo-arc-readout">
          <span className="pogo-arc-label">CGPA</span>
          <strong className="pogo-arc-value font-mono-num">
            {cumulative !== null ? cumulative.toFixed(2) : '—'}
          </strong>
          {delta !== null && (
            <span
              className={`pogo-arc-delta font-mono-num ${
                delta < 0 ? 'text-danger' : delta > 0 ? 'text-accent' : 'text-ink-muted'
              }`}
            >
              {delta >= 0 ? `+${delta.toFixed(2)}` : delta.toFixed(2)}
            </span>
          )}
        </div>

        <div className="pogo-arc-scale font-mono-num" aria-hidden="true">
          <span>0.00</span>
          <span>4.00</span>
        </div>
      </div>

      <div className="pogo-cgpa-meta">
        <div className="pogo-cgpa-stat">
          <span className="section-label">Semester GPA</span>
          <strong className="font-mono-num text-lg font-semibold text-ink">
            {semester !== null ? semester.toFixed(2) : '—'}
          </strong>
        </div>
        <div className="pogo-cgpa-stat">
          <span className="section-label">Grade Scale</span>
          <strong className="font-mono-num text-lg font-semibold text-ink">
            {bandsCount} bands
          </strong>
        </div>
      </div>
    </section>
  )
}

export function Simulator({
  yearId,
  semesterId,
  courses,
  rows,
  bands,
  onOpenScale,
  onEnsureContext,
}: {
  yearId?: string
  semesterId?: string
  courses: Course[]
  rows: Assessment[]
  bands: GradeBand[]
  onOpenScale?: () => void
  onEnsureContext?: (context: { yearId: string; semesterId: string }) => void
}) {
  const [mode, setMode] = useState<'batch' | 'single'>('batch')
  const [selectedCourseId, setSelectedCourseId] = useState('')
  const [batchOpen, setBatchOpen] = useState(false)
  const [prior, setPrior] = useState('0')
  const [credits, setCredits] = useState('0')
  const [target, setTarget] = useState('3.50')
  const [includePrior, setIncludePrior] = useState(true)
  const [scores, setScores] = useState<Record<string, number>>({})
  const [result, setResult] = useState('')
  const [inlineError, setInlineError] = useState('')

  const effectivePrior = includePrior ? Number(prior) : 0
  const effectiveCredits = includePrior ? Number(credits) : 0

  const inputsValid =
    [prior, credits, target].every(value => value.trim()) &&
    Number(prior) >= 0 &&
    Number(prior) <= 4 &&
    Number(target) >= 0 &&
    Number(target) <= 4 &&
    Number(credits) >= 0 &&
    Number.isInteger(Number(credits))

  const model = courses.map(course => ({
    course,
    progress: assessmentProgress(rows.filter(row => row.courseId === course.id)),
  }))

  const gpa = inputsValid ? projectGpa(model, scores, bands, effectivePrior, effectiveCredits) : null
  const hasInvalidWeights = model.some(row => !validWeight(row.progress.weight))

  const activeSingleCourse = courses.find(c => c.id === selectedCourseId) ?? courses[0]

  function solve() {
    const solution = solveFinals(model, bands, effectivePrior, effectiveCredits, Number(target))
    if (!solution) {
      setResult('This target is out of reach even with full marks on every remaining final.')
      return
    }
    setScores(solution)
    setResult('Minimum combined final percentages applied.')
  }

  const cumulativeVal = gpa?.cumulative ?? null
  const delta =
    cumulativeVal !== null && includePrior && Number(credits) > 0
      ? cumulativeVal - Number(prior)
      : null

  return (
    <div className="flex flex-col gap-6">
      {/* Top Toolbar: Mode Switcher + Lump Batch Add + Edit Grade Scale */}
      <div className="grades-mode-bar">
        <div className="grades-segmented" role="tablist" aria-label="Grades view mode">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'batch'}
            className="grades-seg-btn"
            onClick={() => setMode('batch')}
          >
            All-Subjects Simulator
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'single'}
            className="grades-seg-btn"
            onClick={() => setMode('single')}
          >
            Single Course Marks
          </button>
        </div>

        <div className="inline-actions">
          <Button type="button" variant="primary" size="sm" onClick={() => setBatchOpen(true)}>
            <RowsPlusBottom size={15} weight="regular" aria-hidden="true" />
            + Lump / Add Multiple Subjects
          </Button>
          {onOpenScale && (
            <Button type="button" variant="secondary" size="sm" onClick={onOpenScale}>
              <SlidersHorizontal size={15} weight="regular" aria-hidden="true" />
              Edit Grade Scale
            </Button>
          )}
        </div>
      </div>

      {mode === 'single' ? (
        <div className="pogo-card flex flex-col gap-5">
          {courses.length ? (
            <>
              <div className="max-w-sm">
                <Field label="Select course">
                  <Select
                    aria-label="Course for carry marks"
                    value={activeSingleCourse?.id ?? ''}
                    onChange={e => setSelectedCourseId(e.target.value)}
                  >
                    {courses.map(course => (
                      <option key={course.id} value={course.id}>
                        {course.code} · {course.name}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
              {activeSingleCourse && (
                <CourseGrades
                  key={activeSingleCourse.id}
                  course={activeSingleCourse}
                  bands={bands}
                  rows={rows.filter(r => r.courseId === activeSingleCourse.id)}
                />
              )}
            </>
          ) : (
            <Empty icon={Calculator} title="No semester courses" action="Add Multiple Subjects" onAction={() => setBatchOpen(true)}>
              Add subjects in a lump batch or from the sidebar to track carry marks.
            </Empty>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-6">
          {/* CP-Style Semicircular CGPA Arc Gauge Hero */}
          <CgpaArcGauge
            cumulative={cumulativeVal}
            semester={gpa?.semester ?? null}
            delta={delta}
            bandsCount={bands.length}
          />

          <div className="sim-layout-cards">
            {/* Baseline & Target Card */}
            <section className="pogo-card flex flex-col gap-3">
              <div className="section-label">Baseline &amp; target</div>
              <div className="hairline-row">
                <label htmlFor="sim-target" className="text-sm font-medium text-ink">
                  Target cumulative CGPA
                </label>
                <Input
                  id="sim-target"
                  aria-label="Target cumulative CGPA"
                  type="number"
                  min="0"
                  max="4"
                  step="0.01"
                  className="w-24 font-mono-num text-right"
                  value={target}
                  onChange={e => {
                    setTarget(e.target.value)
                    setResult('')
                  }}
                />
              </div>

              <div className="hairline-row">
                <label htmlFor="sim-include-prior" className="text-sm text-ink-muted">
                  Include prior credits
                </label>
                <Switch
                  id="sim-include-prior"
                  checked={includePrior}
                  onCheckedChange={checked => {
                    setIncludePrior(checked)
                    setResult('')
                  }}
                />
              </div>

              {includePrior && (
                <>
                  <div className="hairline-row">
                    <label htmlFor="sim-prior" className="text-sm font-medium text-ink">
                      Prior CGPA
                    </label>
                    <Input
                      id="sim-prior"
                      aria-label="Prior CGPA"
                      type="number"
                      min="0"
                      max="4"
                      step="0.01"
                      className="w-24 font-mono-num text-right"
                      value={prior}
                      onChange={e => {
                        setPrior(e.target.value)
                        setResult('')
                      }}
                    />
                  </div>
                  <div className="hairline-row">
                    <label htmlFor="sim-credits" className="text-sm font-medium text-ink">
                      Prior completed credits
                    </label>
                    <Input
                      id="sim-credits"
                      aria-label="Prior completed credits"
                      type="number"
                      min="0"
                      step="1"
                      className="w-24 font-mono-num text-right"
                      value={credits}
                      onChange={e => {
                        setCredits(e.target.value)
                        setResult('')
                      }}
                    />
                  </div>
                </>
              )}

              <div className="inline-actions pt-2">
                <Button
                  variant="primary"
                  disabled={!inputsValid || !courses.length || hasInvalidWeights}
                  onClick={solve}
                >
                  <Sparkle size={15} weight="fill" aria-hidden="true" /> Auto-Solve Needed Finals
                </Button>
                <Button
                  variant="ghost"
                  onClick={() => {
                    setScores({})
                    setResult('')
                  }}
                >
                  Reset scores
                </Button>
              </div>

              {!inputsValid && <Notice>Enter GPAs from 0 to 4 and a whole number of completed credits.</Notice>}
              {hasInvalidWeights && (
                <Notice>Projections are provisional. Set each course’s assessment weights to 100% to auto-solve.</Notice>
              )}
              {inlineError && <Notice>{inlineError}</Notice>}
              {result && (
                <p className="quiet" role="status">
                  {result}
                </p>
              )}
            </section>

            {/* Subjects · Inline Carry Marks & What-If Finals Card */}
            <section className="pogo-card flex flex-col gap-2">
              <div className="section-label pb-1">Subjects · Inline Carry Marks &amp; What-If Finals</div>
              {model.map(({ course, progress }) => {
                const score = scores[course.id] ?? 0
                const carryWeight = Math.max(0, 100 - progress.finalWeight)
                const totalScore = progress.base + (score * progress.finalWeight) / 100
                const grade = gradeFor(totalScore, bands)
                return (
                  <div className="sim-course-card" key={course.id}>
                    <div className="flex items-center justify-between gap-2">
                      <div className="course-ident">
                        <span style={{ '--course': courseColor(course.id) } as CSSProperties} className="course-dot" />
                        <div className="min-w-0">
                          <div className="truncate font-display text-sm font-semibold text-ink">
                            {course.code} <span className="font-sans font-normal text-ink-muted">· {course.name}</span>
                          </div>
                          <small>
                            {course.creditHours} {course.creditHours === 1 ? 'cr' : 'crs'} · Projected {formatNumber(totalScore, 1)}%
                          </small>
                        </div>
                      </div>
                      <Badge variant="outline" className="font-mono-num min-w-[2.75rem] justify-center rounded-full border-accent/30 bg-accent-subtle text-accent font-semibold">
                        {grade?.letter ?? '—'}
                      </Badge>
                    </div>

                    {/* Inline editable Carry Earned / Max & Final Weight % */}
                    <div className="sim-inline-marks">
                      <div className="sim-inline-field">
                        <span className="text-[11px] text-ink-muted">Carry earned / {formatNumber(carryWeight, 0)}</span>
                        <EditableCell
                          label={`${course.code} carry earned`}
                          value={Number(progress.carry.toFixed(2))}
                          numeric
                          onSave={async value => {
                            const num = Number(value)
                            if (!Number.isFinite(num) || num < 0 || num > carryWeight) {
                              throw new Error(`Enter 0–${formatNumber(carryWeight, 0)}.`)
                            }
                            setInlineError('')
                            await saveInlineCourseCarry(course.id, num, progress.finalWeight)
                          }}
                        />
                      </div>
                      <div className="sim-inline-field">
                        <span className="text-[11px] text-ink-muted">Final weight %</span>
                        <EditableCell
                          label={`${course.code} final weight`}
                          value={Number(progress.finalWeight.toFixed(2))}
                          numeric
                          onSave={async value => {
                            const num = Number(value)
                            if (!Number.isFinite(num) || num < 0 || num > 100) {
                              throw new Error('Enter 0–100%.')
                            }
                            setInlineError('')
                            const nextCarryMax = 100 - num
                            const scaledCarry = carryWeight > 0
                              ? (progress.carry / carryWeight) * nextCarryMax
                              : 0
                            await saveInlineCourseCarry(course.id, scaledCarry, num)
                          }}
                        />
                      </div>
                    </div>

                    {/* What-If Final Exam Slider + Numeric Input */}
                    <div className="sim-whatif-row">
                      <div className="slider-cell flex-1">
                        <label id={`slider-${course.id}`}>
                          {progress.finalWeight ? `What-if final: ${formatNumber(score, 1)}%` : 'No final exam'}
                        </label>
                        <Slider
                          aria-labelledby={`slider-${course.id}`}
                          thumbLabel={`What-if final for ${course.code}`}
                          max={100}
                          step={0.1}
                          value={[score]}
                          disabled={!progress.finalWeight}
                          onValueChange={([percent]) => {
                            setScores(previous => ({ ...previous, [course.id]: percent }))
                            setResult('')
                          }}
                        />
                      </div>
                      <Input
                        aria-label={`What-if final score input for ${course.code}`}
                        type="number"
                        min={0}
                        max={100}
                        step={0.5}
                        disabled={!progress.finalWeight}
                        className="h-8 w-20 font-mono-num text-right shrink-0"
                        value={progress.finalWeight ? Number(score.toFixed(1)) : ''}
                        onChange={e => {
                          const val = Math.max(0, Math.min(100, Number(e.target.value) || 0))
                          setScores(previous => ({ ...previous, [course.id]: val }))
                          setResult('')
                        }}
                      />
                    </div>
                  </div>
                )
              })}
              {!courses.length && (
                <Empty icon={Target} title="No semester courses" action="Add Multiple Subjects" onAction={() => setBatchOpen(true)}>
                  Add subjects in one batch to simulate your semester GPA and cumulative CGPA.
                </Empty>
              )}
            </section>
          </div>
        </div>
      )}

      {batchOpen && (
        <BatchCoursesModal
          yearId={yearId}
          semesterId={semesterId}
          defaultTarget={bands[0]?.letter ?? 'A'}
          onCreated={next => onEnsureContext?.(next)}
          close={() => setBatchOpen(false)}
        />
      )}
    </div>
  )
}
