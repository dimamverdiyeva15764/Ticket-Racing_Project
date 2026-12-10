import { useMemo } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { eventsApi } from '../../api/client'
import type { TicketEvent } from '../../api/types'
import { useAuth } from '../../auth/AuthContext'
import { Icon } from '../../components/Icon'
import { EmptyState, ErrorState, LoadingRegion, NotSupported, Skeleton } from '../../components/StateViews'
import { categoryLabel } from '../../lib/categories'
import { byStartsAt, inventoryOf, isPast } from '../../lib/events'
import { formatDateTime, formatMoney, pluralize } from '../../lib/format'
import { useDocumentTitle } from '../../lib/hooks'
import { useAsync } from '../../lib/useAsync'
import { CreateEventForm } from './CreateEventForm'
import './OrganizerPage.css'

type Tab = 'events' | 'create'

const revenueOf = (event: TicketEvent) => event.sections.reduce((sum, s) => sum + s.sold * s.price_cents, 0)

export function OrganizerPage() {
  useDocumentTitle('Organizer console')
  const { session } = useAuth()
  const [params, setParams] = useSearchParams()
  const tab: Tab = params.get('tab') === 'create' ? 'create' : 'events'
  const selectTab = (next: Tab) => setParams(next === 'events' ? {} : { tab: next }, { replace: true })

  return (
    <div className="container page">
      <header className="page-header">
        <div>
          <p className="page-header__eyebrow">Organizer console</p>
          <h1 className="page-header__title">Your events</h1>
          <p className="page-header__subtitle">
            Publish events and follow live inventory and revenue, signed in as {session?.username}.
          </p>
        </div>
        {tab === 'events' && (
          <button type="button" className="btn btn--primary" onClick={() => selectTab('create')}>
            <Icon name="plus" /> Create event
          </button>
        )}
      </header>

      <div className="tabs" role="tablist" aria-label="Organizer sections">
        <button
          type="button"
          role="tab"
          id="tab-events"
          aria-selected={tab === 'events'}
          aria-controls="panel-organizer"
          className="tabs__tab"
          onClick={() => selectTab('events')}
        >
          <Icon name="calendar" /> My events
        </button>
        <button
          type="button"
          role="tab"
          id="tab-create"
          aria-selected={tab === 'create'}
          aria-controls="panel-organizer"
          className="tabs__tab"
          onClick={() => selectTab('create')}
        >
          <Icon name="plus" /> Create event
        </button>
      </div>

      <div role="tabpanel" id="panel-organizer" aria-labelledby={`tab-${tab}`}>
        {tab === 'events' ? (
          <MyEvents username={session?.username ?? ''} onCreate={() => selectTab('create')} />
        ) : (
          <CreateEventForm />
        )}
      </div>
    </div>
  )
}

function MyEvents({ username, onCreate }: { username: string; onCreate: () => void }) {
  const { data, error, loading, refreshing, reload } = useAsync((signal) => eventsApi.list(signal), [])

  const mine = useMemo(
    () => (data ?? []).filter((e) => e.created_by === username).sort(byStartsAt),
    [data, username],
  )
  const totals = useMemo(
    () =>
      mine.reduce(
        (acc, e) => {
          const inv = inventoryOf(e)
          return {
            sold: acc.sold + inv.sold,
            held: acc.held + inv.held,
            capacity: acc.capacity + inv.total,
            revenue: acc.revenue + revenueOf(e),
          }
        },
        { sold: 0, held: 0, capacity: 0, revenue: 0 },
      ),
    [mine],
  )

  if (loading && !data) {
    return (
      <LoadingRegion label="Loading your events">
        <div className="stack">
          <Skeleton height="96px" radius="var(--radius-lg)" />
          <Skeleton height="220px" radius="var(--radius-lg)" />
        </div>
      </LoadingRegion>
    )
  }
  if (!data) return <ErrorState error={error} title="We could not load your events" onRetry={() => reload()} />

  return (
    <div className="organizer">
      <div className="organizer__stats">
        <Stat label="Events" value={String(mine.length)} />
        <Stat label="Tickets sold" value={`${totals.sold} / ${totals.capacity}`} />
        <Stat label="Seats on hold" value={String(totals.held)} />
        <Stat label="Sold revenue" value={formatMoney(totals.revenue)} highlight />
      </div>

      <div className="organizer__toolbar">
        <div>
          <p className="muted">Revenue = seats sold × section price. Held seats are not counted until paid.</p>
          <ul className="inv-legend" aria-label="Inventory bar legend">
            <li>
              <span className="inv-legend__swatch inv-bar__sold" /> Sold
            </li>
            <li>
              <span className="inv-legend__swatch inv-bar__held" /> Held
            </li>
            <li>
              <span className="inv-legend__swatch inv-bar__available" /> Available
            </li>
          </ul>
        </div>
        <button type="button" className="btn btn--secondary btn--sm" onClick={() => reload(true)} disabled={refreshing}>
          <Icon name="refresh" size={16} className={refreshing ? 'spin' : undefined} /> Refresh
        </button>
      </div>
      {error ? (
        <p className="notice notice--warning" role="status">
          <Icon name="alert-triangle" /> Refresh failed — showing the last loaded numbers.
        </p>
      ) : null}

      {mine.length === 0 ? (
        <EmptyState
          icon="calendar"
          title="You have not published any events yet"
          action={
            <button type="button" className="btn btn--primary" onClick={onCreate}>
              <Icon name="plus" /> Create your first event
            </button>
          }
        >
          Create an event with up to 20 sections and it goes on sale at the time you choose.
        </EmptyState>
      ) : (
        mine.map((e) => <OrganizerEventCard key={e.event_id} event={e} />)
      )}

      <NotSupported title="Editing and deleting events is not available">
        Once published, an event cannot be changed or removed. Double-check details before you create it.
      </NotSupported>
    </div>
  )
}

function Stat({ label, value, highlight }: { label: string; value: string; highlight?: boolean }) {
  return (
    <div className={highlight ? 'stat stat--highlight' : 'stat'}>
      <p className="stat__label">{label}</p>
      <p className="stat__value">{value}</p>
    </div>
  )
}

function OrganizerEventCard({ event }: { event: TicketEvent }) {
  const inv = inventoryOf(event)
  const revenue = revenueOf(event)
  const past = isPast(event)
  const onSale = !past && new Date(event.sale_opens_at).getTime() <= Date.now()

  return (
    <article className="card org-event">
      <div className="card__header org-event__head">
        <div>
          <h2 className="card__title">
            <Link to={`/events/${event.event_id}`}>{event.name}</Link>
          </h2>
          <p className="muted org-event__meta">
            {formatDateTime(event.starts_at)}
            {event.venue ? ` · ${event.venue}` : ''} · {categoryLabel(event.category)}
          </p>
        </div>
        <div className="org-event__badges">
          {past ? (
            <span className="badge">Ended</span>
          ) : onSale ? (
            <span className="badge badge--success">On sale</span>
          ) : (
            <span className="badge badge--info">Sales open {formatDateTime(event.sale_opens_at)}</span>
          )}
        </div>
      </div>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th scope="col">Section</th>
              <th scope="col" className="num">
                Price
              </th>
              <th scope="col">Inventory</th>
              <th scope="col" className="num">
                Available
              </th>
              <th scope="col" className="num">
                Held
              </th>
              <th scope="col" className="num">
                Sold
              </th>
              <th scope="col" className="num">
                Revenue
              </th>
            </tr>
          </thead>
          <tbody>
            {event.sections.map((s) => (
              <tr key={s.section}>
                <th scope="row">{s.section}</th>
                <td className="num">{formatMoney(s.price_cents)}</td>
                <td className="org-event__bar-cell">
                  <InventoryBar available={s.available} held={s.held} sold={s.sold} />
                </td>
                <td className="num">{s.available}</td>
                <td className="num">{s.held}</td>
                <td className="num">{s.sold}</td>
                <td className="num">{formatMoney(s.sold * s.price_cents)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">Total</th>
              <td />
              <td className="org-event__bar-cell">
                <InventoryBar available={inv.available} held={inv.held} sold={inv.sold} />
              </td>
              <td className="num">{inv.available}</td>
              <td className="num">{inv.held}</td>
              <td className="num">{inv.sold}</td>
              <td className="num">
                <strong>{formatMoney(revenue)}</strong>
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
      <p className="org-event__foot muted">
        {pluralize(inv.sold, 'ticket')} sold of {inv.total} · {Math.round((inv.sold / Math.max(1, inv.total)) * 100)}% sold
      </p>
    </article>
  )
}

function InventoryBar({ available, held, sold }: { available: number; held: number; sold: number }) {
  const total = Math.max(1, available + held + sold)
  const pct = (n: number) => `${(n / total) * 100}%`
  return (
    <div
      className="inv-bar"
      role="img"
      aria-label={`${sold} sold, ${held} held, ${available} available`}
    >
      <span className="inv-bar__sold" style={{ width: pct(sold) }} />
      <span className="inv-bar__held" style={{ width: pct(held) }} />
      <span className="inv-bar__available" style={{ width: pct(available) }} />
    </div>
  )
}
