import { useState, type CSSProperties } from 'react'
import { ArrowDown, ArrowUp, Calculator, Plus, Sparkles, Target, Trash2 } from 'lucide-react'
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
                <IconButton icon={Trash2} label={`Remove grade ${index + 1}`} onClick={() => setDraft(rows => rows.filter(row => row.id !== band.id))} />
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
            <Plus size={14} strokeWidth={1.5} /> Add grade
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
      {/* Course progress summary — quiet hairline bar, no stat tiles */}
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

      {/* Assessments table (C1) */}
      <section className="flex flex-col gap-3">
        <div className="section-head">
          <div>
            <h2>Assessments</h2>
            <p>Click any cell to edit inline. Press Enter to save or Esc to cancel.</p>
          </div>
          <Button variant="primary" size="sm" onClick={() => setModal('new')}>
            <Plus size={14} strokeWidth={1.5} aria-hidden="true" /> Assessment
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
                        <IconButton icon={Trash2} label={`Delete ${row.name}`} onClick={() => setModal(row)} />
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

export function Simulator({ courses, rows, bands }: { courses: Course[]; rows: Assessment[]; bands: GradeBand[] }) {
  const [prior, setPrior] = useState('0')
  const [credits, setCredits] = useState('0')
  const [target, setTarget] = useState('3.50')
  const [includePrior, setIncludePrior] = useState(true)
  const [scores, setScores] = useState<Record<string, number>>({})
  const [result, setResult] = useState('')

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
  const scalePct = cumulativeVal !== null ? Math.min(100, Math.max(0, (cumulativeVal / 4) * 100)) : 0

  return (
    <div className="sim-layout">
      {/* Left column: Hairline inputs & course sliders (max-w 520px) */}
      <section className="flex flex-col gap-6">
        <div className="flex flex-col">
          <div className="section-label pb-2">Baseline & target</div>
          <div className="hairline-row">
            <label htmlFor="sim-target" className="text-sm text-ink">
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
                <label htmlFor="sim-prior" className="text-sm text-ink">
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
                <label htmlFor="sim-credits" className="text-sm text-ink">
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
        </div>

        {!inputsValid && <Notice>Enter GPAs from 0 to 4 and a whole number of completed credits.</Notice>}
        {hasInvalidWeights && (
          <Notice>Projections are provisional. Set each course’s assessment weights to 100% to auto-solve.</Notice>
        )}

        <div className="flex flex-col">
          <div className="section-label pb-2">What-if final marks</div>
          {model.map(({ course, progress }) => {
            const score = scores[course.id] ?? 0
            const grade = gradeFor(progress.base + (score * progress.finalWeight) / 100, bands)
            return (
              <div className="sim-row" key={course.id}>
                <div className="course-ident">
                  <span style={{ '--course': courseColor(course.id) } as CSSProperties} className="course-dot" />
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium text-ink">{course.code}</div>
                    <small>
                      {course.creditHours} {course.creditHours === 1 ? 'cr' : 'crs'}
                    </small>
                  </div>
                </div>
                <div className="slider-cell">
                  <label id={`slider-${course.id}`}>
                    {progress.finalWeight ? `${formatNumber(score, 1)}%` : 'No final'}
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
                <Badge variant="outline" className="font-mono-num min-w-[2.5rem] justify-center">
                  {grade?.letter ?? '—'}
                </Badge>
              </div>
            )
          })}
          {!courses.length && (
            <Empty icon={Target} title="No semester courses">
              Add a course to model its impact on your semester GPA.
            </Empty>
          )}
        </div>

        <div className="inline-actions">
          <Button
            variant="primary"
            disabled={!inputsValid || !courses.length || hasInvalidWeights}
            onClick={solve}
          >
            <Sparkles size={15} strokeWidth={1.5} aria-hidden="true" /> Auto-Solve Needed Finals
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

        {result && (
          <p className="quiet" role="status">
            {result}
          </p>
        )}
      </section>

      {/* Right column: Sticky CGPA Readout (C2) */}
      <aside className="sim-result-sticky flex flex-col gap-5" aria-label="Projected CGPA readout">
        <div>
          <div className="section-label">Projected cumulative CGPA</div>
          <div className="mt-2 flex items-baseline gap-3">
            <strong className="font-mono-num text-[2.125rem] leading-none font-medium text-ink">
              {cumulativeVal !== null ? cumulativeVal.toFixed(2) : '—'}
            </strong>
            {delta !== null && (
              <span
                className={`font-mono-num text-sm ${
                  delta < 0 ? 'text-danger' : delta > 0 ? 'text-accent' : 'text-ink-muted'
                }`}
              >
                {delta >= 0 ? `+${delta.toFixed(2)}` : delta.toFixed(2)}
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <Progress aria-label="CGPA out of 4.0 scale" value={scalePct} className="h-0.5" />
          <div className="flex justify-between font-mono-num text-xs text-ink-faint">
            <span>0.00</span>
            <span>4.00</span>
          </div>
        </div>

        <div className="flex items-center justify-between border-t border-hairline pt-4 text-sm">
          <span className="text-ink-muted">Projected semester GPA</span>
          <strong className="font-mono-num font-medium text-ink">
            {gpa?.semester !== null && gpa?.semester !== undefined ? gpa.semester.toFixed(2) : '—'}
          </strong>
        </div>
      </aside>
    </div>
  )
}
