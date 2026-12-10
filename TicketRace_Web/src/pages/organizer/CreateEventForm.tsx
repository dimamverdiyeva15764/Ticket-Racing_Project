import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { eventsApi, isApiError } from '../../api/client'
import { CATEGORIES, type Category, type NewEvent } from '../../api/types'
import { Icon } from '../../components/Icon'
import { Spinner } from '../../components/StateViews'
import { useToast } from '../../components/Toast'
import { CATEGORY_SINGULAR } from '../../lib/categories'
import { describeError } from '../../lib/errors'
import { formatMoney } from '../../lib/format'

const MAX_SECTIONS = 20
const MAX_SEATS = 50
const SECTION_NAME = /^[A-Za-z0-9_-]{1,16}$/
const PRICE = /^\d+(\.\d{1,2})?$/

interface SectionDraft {
  key: number
  section: string
  seatCount: string
  price: string
}

interface Draft {
  name: string
  venue: string
  description: string
  category: Category | ''
  imageUrl: string
  startsAt: string
  saleOpensAt: string
  sections: SectionDraft[]
}

type Errors = Partial<Record<'name' | 'venue' | 'description' | 'imageUrl' | 'startsAt' | 'saleOpensAt' | 'sections', string>> & {
  section?: Record<number, Partial<Record<'section' | 'seatCount' | 'price', string>>>
}

const emptyDraft = (): Draft => ({
  name: '',
  venue: '',
  description: '',
  category: '',
  imageUrl: '',
  startsAt: '',
  saleOpensAt: '',
  sections: [{ key: 0, section: 'A', seatCount: '40', price: '45.00' }],
})

function toCents(price: string): number {
  const [whole = '0', fraction = ''] = price.split('.')
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
}

function validate(d: Draft): Errors {
  const e: Errors = {}
  const name = d.name.trim()
  if (name.length < 1) e.name = 'Give the event a name.'
  else if (name.length > 200) e.name = 'Use at most 200 characters.'
  if (d.venue.trim().length > 200) e.venue = 'Use at most 200 characters.'
  if (d.description.trim().length > 2000) e.description = 'Use at most 2000 characters.'
  if (d.imageUrl.trim()) {
    try {
      const url = new URL(d.imageUrl.trim())
      if (url.protocol !== 'https:') e.imageUrl = 'The image URL must start with https://'
    } catch {
      e.imageUrl = 'Enter a full URL such as https://example.com/poster.jpg'
    }
  }
  const starts = d.startsAt ? new Date(d.startsAt).getTime() : NaN
  const opens = d.saleOpensAt ? new Date(d.saleOpensAt).getTime() : NaN
  if (Number.isNaN(starts)) e.startsAt = 'Choose when the event starts.'
  if (Number.isNaN(opens)) e.saleOpensAt = 'Choose when ticket sales open.'
  else if (!Number.isNaN(starts) && opens > starts) e.saleOpensAt = 'Sales must open before the event starts.'

  if (d.sections.length < 1) e.sections = 'Add at least one section.'
  if (d.sections.length > MAX_SECTIONS) e.sections = `Use at most ${MAX_SECTIONS} sections.`
  const seen = new Set<string>()
  d.sections.forEach((s, i) => {
    const errs: Partial<Record<'section' | 'seatCount' | 'price', string>> = {}
    const sectionName = s.section.trim()
    if (!SECTION_NAME.test(sectionName)) errs.section = '1–16 letters, numbers, - or _'
    else if (seen.has(sectionName)) errs.section = 'Section names must be unique.'
    seen.add(sectionName)
    const seats = Number(s.seatCount)
    if (!/^\d+$/.test(s.seatCount) || seats < 1 || seats > MAX_SEATS) errs.seatCount = `1–${MAX_SEATS} seats`
    if (!PRICE.test(s.price.trim())) errs.price = 'Enter a price like 25 or 25.50'
    if (Object.keys(errs).length > 0) {
      e.section = { ...e.section, [i]: errs }
    }
  })
  return e
}

function toRequest(d: Draft): NewEvent {
  const optional = (v: string) => (v.trim() ? v.trim() : null)
  return {
    name: d.name.trim(),
    venue: optional(d.venue),
    description: optional(d.description),
    category: d.category || null,
    image_url: optional(d.imageUrl),
    // datetime-local values are local time; toISOString() adds an explicit UTC offset.
    starts_at: new Date(d.startsAt).toISOString(),
    sale_opens_at: new Date(d.saleOpensAt).toISOString(),
    sections: d.sections.map((s) => ({
      section: s.section.trim(),
      seat_count: Number(s.seatCount),
      price_cents: toCents(s.price.trim()),
    })),
  }
}

function nextSectionName(sections: SectionDraft[]): string {
  const used = new Set(sections.map((s) => s.section.trim()))
  for (let i = 0; i < 26; i++) {
    const letter = String.fromCharCode(65 + i)
    if (!used.has(letter)) return letter
  }
  return ''
}

export function CreateEventForm() {
  const id = useId()
  const toast = useToast()
  const [draft, setDraft] = useState<Draft>(emptyDraft)
  const [submitted, setSubmitted] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [serverError, setServerError] = useState<string | null>(null)
  const [created, setCreated] = useState<{ id: string; name: string } | null>(null)
  const nextKey = useRef(1)
  const formRef = useRef<HTMLFormElement>(null)
  const successRef = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    if (!created) return
    window.scrollTo({ top: 0 })
    successRef.current?.focus()
  }, [created])

  const errors = validate(draft)
  const err = (field: Exclude<keyof Errors, 'section'>) => (submitted ? errors[field] : undefined)
  const sectionErr = (i: number, field: 'section' | 'seatCount' | 'price') =>
    submitted ? errors.section?.[i]?.[field] : undefined

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((d) => ({ ...d, [key]: value }))
  const setSection = (key: number, patch: Partial<SectionDraft>) =>
    setDraft((d) => ({ ...d, sections: d.sections.map((s) => (s.key === key ? { ...s, ...patch } : s)) }))
  const addSection = () =>
    setDraft((d) => ({
      ...d,
      sections: [...d.sections, { key: nextKey.current++, section: nextSectionName(d.sections), seatCount: '40', price: '' }],
    }))
  const removeSection = (key: number) => setDraft((d) => ({ ...d, sections: d.sections.filter((s) => s.key !== key) }))

  const capacity = draft.sections.reduce((sum, s) => sum + (Number(s.seatCount) || 0), 0)
  const potential = draft.sections.reduce(
    (sum, s) => sum + (PRICE.test(s.price.trim()) ? toCents(s.price.trim()) * (Number(s.seatCount) || 0) : 0),
    0,
  )

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setSubmitted(true)
    if (submitting) return
    if (Object.keys(errors).length > 0) {
      toast.error('Please fix the highlighted fields')
      // Errors render on this submit; move focus to the first one afterwards.
      requestAnimationFrame(() => formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus())
      return
    }
    setSubmitting(true)
    setServerError(null)
    try {
      const result = await eventsApi.create(toRequest(draft))
      toast.success('Event published', `${draft.name.trim()} is now listed on TicketRace.`)
      setCreated({ id: result.event_id, name: draft.name.trim() })
      setDraft(emptyDraft())
      setSubmitted(false)
    } catch (error) {
      setServerError(
        isApiError(error) && error.status === 422
          ? `The server rejected the event: ${error.message}`
          : describeError(error),
      )
    } finally {
      setSubmitting(false)
    }
  }

  if (created) {
    return (
      <div className="create-success card card__body">
        <span className="create-success__icon">
          <Icon name="check-circle" size={30} />
        </span>
        <h2 ref={successRef} tabIndex={-1} className="create-success__title">
          “{created.name}” is published
        </h2>
        <p className="muted">Buyers can see it now. Tickets go on sale at the time you set.</p>
        <div className="create-success__actions">
          <Link to={`/events/${created.id}`} className="btn btn--primary">
            View event page <Icon name="arrow-right" size={16} />
          </Link>
          <button type="button" className="btn btn--secondary" onClick={() => setCreated(null)}>
            <Icon name="plus" /> Create another
          </button>
        </div>
      </div>
    )
  }

  const fieldProps = (field: Exclude<keyof Errors, 'section'>) => ({
    'aria-invalid': err(field) ? true : undefined,
    'aria-describedby': err(field) ? `${id}-${field}-error` : undefined,
  })
  const fieldError = (field: Exclude<keyof Errors, 'section'>) =>
    err(field) ? (
      <p className="field__error" id={`${id}-${field}-error`}>
        <Icon name="alert-circle" size={14} /> {err(field)}
      </p>
    ) : null

  return (
    <form ref={formRef} className="create-form" onSubmit={onSubmit} noValidate>
      {serverError && (
        <p className="notice notice--danger" role="alert">
          <Icon name="alert-circle" /> {serverError}
        </p>
      )}

      <section className="card card__body create-form__section" aria-labelledby={`${id}-basics`}>
        <h2 id={`${id}-basics`} className="section-title">
          Event details
        </h2>
        <div className="create-form__grid">
          <div className="field create-form__wide">
            <label className="field__label" htmlFor={`${id}-name`}>
              Event name <span aria-hidden="true">*</span>
            </label>
            <input
              id={`${id}-name`}
              className="input"
              maxLength={200}
              value={draft.name}
              onChange={(e) => set('name', e.target.value)}
              required
              {...fieldProps('name')}
            />
            {fieldError('name')}
          </div>
          <div className="field">
            <label className="field__label" htmlFor={`${id}-venue`}>
              Venue
            </label>
            <input
              id={`${id}-venue`}
              className="input"
              maxLength={200}
              value={draft.venue}
              onChange={(e) => set('venue', e.target.value)}
              {...fieldProps('venue')}
            />
            {fieldError('venue')}
          </div>
          <div className="field">
            <label className="field__label" htmlFor={`${id}-category`}>
              Category
            </label>
            <select
              id={`${id}-category`}
              className="select"
              value={draft.category}
              onChange={(e) => set('category', e.target.value as Category | '')}
            >
              <option value="">No category</option>
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {CATEGORY_SINGULAR[c]}
                </option>
              ))}
            </select>
          </div>
          <div className="field create-form__wide">
            <label className="field__label" htmlFor={`${id}-description`}>
              Description
            </label>
            <textarea
              id={`${id}-description`}
              className="textarea"
              maxLength={2000}
              value={draft.description}
              onChange={(e) => set('description', e.target.value)}
              {...fieldProps('description')}
            />
            <p className="field__hint">{draft.description.length} / 2000</p>
            {fieldError('description')}
          </div>
          <div className="field create-form__wide">
            <label className="field__label" htmlFor={`${id}-image`}>
              Image URL <span className="field__hint">(optional)</span>
            </label>
            <input
              id={`${id}-image`}
              className="input"
              type="url"
              inputMode="url"
              placeholder="https://…"
              value={draft.imageUrl}
              onChange={(e) => set('imageUrl', e.target.value)}
              {...fieldProps('imageUrl')}
            />
            <p className="field__hint">Without an image, a designed placeholder for the category is shown.</p>
            {fieldError('imageUrl')}
          </div>
          <div className="field">
            <label className="field__label" htmlFor={`${id}-starts`}>
              Starts at <span aria-hidden="true">*</span>
            </label>
            <input
              id={`${id}-starts`}
              className="input"
              type="datetime-local"
              value={draft.startsAt}
              onChange={(e) => set('startsAt', e.target.value)}
              required
              {...fieldProps('startsAt')}
            />
            {fieldError('startsAt')}
          </div>
          <div className="field">
            <label className="field__label" htmlFor={`${id}-opens`}>
              Ticket sales open <span aria-hidden="true">*</span>
            </label>
            <input
              id={`${id}-opens`}
              className="input"
              type="datetime-local"
              value={draft.saleOpensAt}
              max={draft.startsAt || undefined}
              onChange={(e) => set('saleOpensAt', e.target.value)}
              required
              {...fieldProps('saleOpensAt')}
            />
            {fieldError('saleOpensAt')}
          </div>
        </div>
        <p className="field__hint">Times are in your local time zone.</p>
      </section>

      <section className="card card__body create-form__section" aria-labelledby={`${id}-sections`}>
        <div className="create-form__sections-head">
          <div>
            <h2 id={`${id}-sections`} className="section-title">
              Sections & pricing
            </h2>
            <p className="muted">
              Up to {MAX_SECTIONS} sections, each with 1–{MAX_SEATS} seats.
            </p>
          </div>
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            onClick={addSection}
            disabled={draft.sections.length >= MAX_SECTIONS}
          >
            <Icon name="plus" size={16} /> Add section
          </button>
        </div>
        {err('sections') && (
          <p className="field__error">
            <Icon name="alert-circle" size={14} /> {err('sections')}
          </p>
        )}
        <ol className="section-rows">
          {draft.sections.map((s, i) => {
            const rowId = `${id}-s${s.key}`
            return (
              <li key={s.key} className="section-row">
                <div className="field">
                  <label className="field__label" htmlFor={`${rowId}-name`}>
                    Section name
                  </label>
                  <input
                    id={`${rowId}-name`}
                    className="input"
                    maxLength={16}
                    value={s.section}
                    onChange={(e) => setSection(s.key, { section: e.target.value })}
                    aria-invalid={sectionErr(i, 'section') ? true : undefined}
                    aria-describedby={sectionErr(i, 'section') ? `${rowId}-name-error` : undefined}
                  />
                  {sectionErr(i, 'section') && (
                    <p className="field__error" id={`${rowId}-name-error`}>
                      {sectionErr(i, 'section')}
                    </p>
                  )}
                </div>
                <div className="field">
                  <label className="field__label" htmlFor={`${rowId}-seats`}>
                    Seats
                  </label>
                  <input
                    id={`${rowId}-seats`}
                    className="input"
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={MAX_SEATS}
                    step={1}
                    value={s.seatCount}
                    onChange={(e) => setSection(s.key, { seatCount: e.target.value })}
                    aria-invalid={sectionErr(i, 'seatCount') ? true : undefined}
                    aria-describedby={sectionErr(i, 'seatCount') ? `${rowId}-seats-error` : undefined}
                  />
                  {sectionErr(i, 'seatCount') && (
                    <p className="field__error" id={`${rowId}-seats-error`}>
                      {sectionErr(i, 'seatCount')}
                    </p>
                  )}
                </div>
                <div className="field">
                  <label className="field__label" htmlFor={`${rowId}-price`}>
                    Price (USD)
                  </label>
                  <div className="input-prefix">
                    <span aria-hidden="true">$</span>
                    <input
                      id={`${rowId}-price`}
                      className="input"
                      inputMode="decimal"
                      placeholder="0.00"
                      value={s.price}
                      onChange={(e) => setSection(s.key, { price: e.target.value })}
                      aria-invalid={sectionErr(i, 'price') ? true : undefined}
                      aria-describedby={sectionErr(i, 'price') ? `${rowId}-price-error` : undefined}
                    />
                  </div>
                  {sectionErr(i, 'price') && (
                    <p className="field__error" id={`${rowId}-price-error`}>
                      {sectionErr(i, 'price')}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  className="btn btn--ghost btn--sm section-row__remove"
                  onClick={() => removeSection(s.key)}
                  disabled={draft.sections.length <= 1}
                  aria-label={`Remove section ${s.section || i + 1}`}
                >
                  <Icon name="trash" size={16} />
                </button>
              </li>
            )
          })}
        </ol>
        <p className="create-form__totals">
          Capacity <strong>{capacity}</strong> seats · Potential revenue <strong>{formatMoney(potential)}</strong>
        </p>
      </section>

      <div className="create-form__submit">
        <p className="muted">Events cannot be edited or deleted after publishing.</p>
        <button type="submit" className="btn btn--primary btn--lg" disabled={submitting}>
          {submitting ? <Spinner size="sm" label="Publishing" /> : <Icon name="check" />}
          {submitting ? 'Publishing…' : 'Publish event'}
        </button>
      </div>
    </form>
  )
}
