import { useId, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { eventsApi } from '../../api/client'
import { CATEGORIES, type Category, type TicketEvent } from '../../api/types'
import { EventCard, EventCardSkeleton } from '../../components/EventCard'
import { Icon } from '../../components/Icon'
import { EmptyState, ErrorState, LoadingRegion } from '../../components/StateViews'
import { CATEGORY_LABELS } from '../../lib/categories'
import { byStartsAt, inventoryOf, isPast, lowestPrice } from '../../lib/events'
import { formatMoney, pluralize } from '../../lib/format'
import { useDocumentTitle } from '../../lib/hooks'
import { useAsync } from '../../lib/useAsync'
import './EventsPage.css'

type SortKey = 'date' | 'price-asc' | 'price-desc'

interface Filters {
  q: string
  category: Category | ''
  from: string
  to: string
  venue: string
  maxPrice: number | null
  onlyAvailable: boolean
  includePast: boolean
  sort: SortKey
}

function readFilters(params: URLSearchParams): Filters {
  const category = params.get('category') ?? ''
  const sort = params.get('sort')
  const max = params.get('max')
  const maxPrice = max !== null && /^\d+$/.test(max) ? Number(max) : null
  return {
    q: params.get('q') ?? '',
    category: (CATEGORIES as readonly string[]).includes(category) ? (category as Category) : '',
    from: params.get('from') ?? '',
    to: params.get('to') ?? '',
    venue: params.get('venue') ?? '',
    maxPrice,
    onlyAvailable: params.get('available') === '1',
    includePast: params.get('past') === '1',
    sort: sort === 'price-asc' || sort === 'price-desc' ? sort : 'date',
  }
}

function toParams(f: Filters): URLSearchParams {
  const p = new URLSearchParams()
  if (f.q) p.set('q', f.q)
  if (f.category) p.set('category', f.category)
  if (f.from) p.set('from', f.from)
  if (f.to) p.set('to', f.to)
  if (f.venue) p.set('venue', f.venue)
  if (f.maxPrice !== null) p.set('max', String(f.maxPrice))
  if (f.onlyAvailable) p.set('available', '1')
  if (f.includePast) p.set('past', '1')
  if (f.sort !== 'date') p.set('sort', f.sort)
  return p
}

function localDayStart(value: string): number {
  return new Date(`${value}T00:00:00`).getTime()
}

function applyFilters(events: TicketEvent[], f: Filters): TicketEvent[] {
  const now = Date.now()
  const q = f.q.trim().toLowerCase()
  const from = f.from ? localDayStart(f.from) : null
  const to = f.to ? localDayStart(f.to) + 24 * 60 * 60 * 1000 : null

  const result = events.filter((e) => {
    const start = new Date(e.starts_at).getTime()
    if (!f.includePast && isPast(e, now)) return false
    if (q) {
      const haystack = `${e.name} ${e.venue ?? ''} ${e.description ?? ''}`.toLowerCase()
      if (!haystack.includes(q)) return false
    }
    if (f.category && e.category !== f.category) return false
    if (from !== null && start < from) return false
    if (to !== null && start >= to) return false
    if (f.venue && e.venue !== f.venue) return false
    if (f.maxPrice !== null) {
      const price = lowestPrice(e)
      if (price === null || price > f.maxPrice * 100) return false
    }
    if (f.onlyAvailable && inventoryOf(e).available === 0) return false
    return true
  })

  const priceOf = (e: TicketEvent) => lowestPrice(e) ?? Number.POSITIVE_INFINITY
  if (f.sort === 'price-asc') return result.sort((a, b) => priceOf(a) - priceOf(b) || byStartsAt(a, b))
  if (f.sort === 'price-desc') return result.sort((a, b) => priceOf(b) - priceOf(a) || byStartsAt(a, b))
  return result.sort(byStartsAt)
}

function activeFilterCount(f: Filters): number {
  return [f.q, f.category, f.from, f.to, f.venue, f.maxPrice !== null, f.onlyAvailable, f.includePast].filter(
    Boolean,
  ).length
}

export function EventsPage() {
  useDocumentTitle('Events')
  const [params, setParams] = useSearchParams()
  const filters = useMemo(() => readFilters(params), [params])
  const { data, error, loading, reload } = useAsync((signal) => eventsApi.list(signal), [])
  const [panelOpen, setPanelOpen] = useState(false)
  const ids = useId()

  const update = (patch: Partial<Filters>) => setParams(toParams({ ...filters, ...patch }), { replace: true })
  const clearAll = () => setParams(filters.sort === 'date' ? {} : { sort: filters.sort }, { replace: true })

  const venues = useMemo(
    () => [...new Set((data ?? []).flatMap((e) => (e.venue ? [e.venue] : [])))].sort((a, b) => a.localeCompare(b)),
    [data],
  )
  const priceCeiling = useMemo(() => {
    const prices = (data ?? []).flatMap((e) => {
      const p = lowestPrice(e)
      return p === null ? [] : [p]
    })
    return prices.length ? Math.max(1, Math.ceil(Math.max(...prices) / 100)) : 0
  }, [data])
  const results = useMemo(() => (data ? applyFilters(data, filters) : []), [data, filters])
  const filterCount = activeFilterCount(filters)

  return (
    <div className="container page">
      <header className="page-header">
        <div>
          <p className="page-header__eyebrow">Discover</p>
          <h1 className="page-header__title">Find your next event</h1>
          <p className="page-header__subtitle">
            Concerts, sport, theatre and more — with live seat availability.
          </p>
        </div>
      </header>

      <div className="events-layout">
        <button
          type="button"
          className="btn btn--secondary events-layout__toggle"
          aria-expanded={panelOpen}
          aria-controls={`${ids}-filters`}
          onClick={() => setPanelOpen((o) => !o)}
        >
          <Icon name="filter" /> Filters{filterCount > 0 ? ` (${filterCount})` : ''}
        </button>

        <aside
          id={`${ids}-filters`}
          className={panelOpen ? 'filters filters--open' : 'filters'}
          aria-label="Filter events"
        >
          <div className="filters__head">
            <h2 className="filters__title">Filters</h2>
            {filterCount > 0 && (
              <button type="button" className="btn btn--ghost btn--sm" onClick={clearAll}>
                Clear all
              </button>
            )}
          </div>

          <div className="field">
            <label className="field__label" htmlFor={`${ids}-q`}>
              Search
            </label>
            <div className="input-icon">
              <Icon name="search" className="input-icon__icon" />
              <input
                id={`${ids}-q`}
                className="input"
                type="search"
                placeholder="Name, venue or description"
                value={filters.q}
                onChange={(e) => update({ q: e.target.value })}
              />
            </div>
          </div>

          <div className="field">
            <label className="field__label" htmlFor={`${ids}-category`}>
              Category
            </label>
            <select
              id={`${ids}-category`}
              className="select"
              value={filters.category}
              onChange={(e) => update({ category: e.target.value as Category | '' })}
            >
              <option value="">All categories</option>
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {CATEGORY_LABELS[c]}
                </option>
              ))}
            </select>
          </div>

          <fieldset className="field filters__fieldset">
            <legend className="field__label">Date</legend>
            <div className="filters__row">
              <label className="filters__date">
                <span className="field__hint">From</span>
                <input
                  className="input"
                  type="date"
                  value={filters.from}
                  max={filters.to || undefined}
                  onChange={(e) => update({ from: e.target.value })}
                />
              </label>
              <label className="filters__date">
                <span className="field__hint">To</span>
                <input
                  className="input"
                  type="date"
                  value={filters.to}
                  min={filters.from || undefined}
                  onChange={(e) => update({ to: e.target.value })}
                />
              </label>
            </div>
          </fieldset>

          <div className="field">
            <label className="field__label" htmlFor={`${ids}-venue`}>
              Location
            </label>
            <select
              id={`${ids}-venue`}
              className="select"
              value={filters.venue}
              onChange={(e) => update({ venue: e.target.value })}
              disabled={venues.length === 0}
            >
              <option value="">All venues</option>
              {venues.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label className="field__label" htmlFor={`${ids}-max`}>
              Max price
              <span className="filters__value">
                {filters.maxPrice === null ? 'Any' : formatMoney(filters.maxPrice * 100, true)}
              </span>
            </label>
            <input
              id={`${ids}-max`}
              type="range"
              min={0}
              max={priceCeiling}
              step={1}
              value={filters.maxPrice ?? priceCeiling}
              disabled={priceCeiling === 0}
              aria-valuetext={filters.maxPrice === null ? 'Any price' : formatMoney(filters.maxPrice * 100, true)}
              onChange={(e) => {
                const value = Number(e.target.value)
                update({ maxPrice: value >= priceCeiling ? null : value })
              }}
            />
          </div>

          <label className="checkbox">
            <input
              type="checkbox"
              checked={filters.onlyAvailable}
              onChange={(e) => update({ onlyAvailable: e.target.checked })}
            />
            Only events with seats left
          </label>
          <label className="checkbox">
            <input
              type="checkbox"
              checked={filters.includePast}
              onChange={(e) => update({ includePast: e.target.checked })}
            />
            Include past events
          </label>
        </aside>

        <section className="events-results" aria-labelledby={`${ids}-results`}>
          <div className="events-results__bar">
            <h2 id={`${ids}-results`} className="events-results__count" aria-live="polite">
              {data ? pluralize(results.length, 'event') : loading ? 'Loading events…' : 'Events'}
            </h2>
            <label className="events-results__sort">
              <span className="field__hint">Sort by</span>
              <select
                className="select"
                value={filters.sort}
                onChange={(e) => update({ sort: e.target.value as SortKey })}
              >
                <option value="date">Date — soonest first</option>
                <option value="price-asc">Price — low to high</option>
                <option value="price-desc">Price — high to low</option>
              </select>
            </label>
          </div>

          {loading && !data ? (
            <LoadingRegion label="Loading events">
              <div className="grid-cards">
                {Array.from({ length: 6 }, (_, i) => (
                  <EventCardSkeleton key={i} />
                ))}
              </div>
            </LoadingRegion>
          ) : !data ? (
            <ErrorState error={error} title="We could not load events" onRetry={() => reload()} />
          ) : data.length === 0 ? (
            <EmptyState icon="calendar" title="No events yet">
              Nothing is on sale right now. Organizers can publish events from the Organizer console.
            </EmptyState>
          ) : results.length === 0 ? (
            <EmptyState
              icon="search"
              title="No events match your filters"
              action={
                <button type="button" className="btn btn--primary" onClick={clearAll}>
                  Clear filters
                </button>
              }
            >
              Try a different search, widen the date range or raise the maximum price.
            </EmptyState>
          ) : (
            <div className="grid-cards">
              {results.map((e) => (
                <EventCard key={e.event_id} event={e} />
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  )
}
