import { useMemo, useState } from 'react'
import { Archive, Flame, X } from 'lucide-react'
import {
  ensureInbox,
  loadSermons,
  loadSeries,
  INBOX_SERMON_ID,
  type Sermon,
} from './sermons'

/** Modal that answers "which sermon does this verse belong in?" — shown by
 *  the Reader's mark menu, the Wayfinder's right-click menu, and the Map's
 *  right-click menu. Offers a "Saved for later" catch-all plus every sermon
 *  grouped by series so a verse lands on the right week. */
export default function SermonPicker({
  userId,
  verseLabel,
  onPick,
  onCreate,
  onClose,
}: {
  userId: string | null | undefined
  verseLabel: string
  /** Called with an existing sermon's id (or the inbox for "Save for later"). */
  onPick: (sermonId: string) => void
  /** Called when the user wants a brand-new sermon instead. */
  onCreate: () => void
  onClose: () => void
}) {
  const [sermons] = useState<Sermon[]>(() => loadSermons(userId))
  const [series] = useState(() => loadSeries(userId))
  const inbox = useMemo(() => ensureInbox(userId), [userId])

  // Series groups keep their sermons in date order so "Week 2" is visible.
  const grouped = useMemo(() => {
    const real = sermons.filter((s) => s.id !== INBOX_SERMON_ID)
    const groups = series
      .map((se) => ({
        series: se,
        sermons: real
          .filter((s) => s.seriesId === se.id)
          .sort((a, b) => (a.date ?? '').localeCompare(b.date ?? '')),
      }))
      .filter((g) => g.sermons.length > 0)
    const loose = real.filter((s) => !s.seriesId || !series.some((se) => se.id === s.seriesId))
    return { groups, loose }
  }, [sermons, series])

  const row = (s: Sermon, week?: number) => (
    <button
      key={s.id}
      type="button"
      className="sermon-picker-item"
      onClick={() => onPick(s.id)}
    >
      <span className="sermon-picker-item-title">
        {week != null && <em className="sermon-picker-week">Week {week} · </em>}
        {s.title}
      </span>
      <small>
        {s.date ? `${s.date.slice(5)} · ` : ''}
        {s.stops.length} stop{s.stops.length === 1 ? '' : 's'}
      </small>
    </button>
  )

  return (
    <div className="sermon-picker-backdrop" onClick={onClose}>
      <div
        className="sermon-picker"
        role="dialog"
        aria-modal="true"
        aria-label="Choose a sermon"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sermon-picker-head">
          <div className="sermon-picker-heading">
            <Flame size={14} />
            <span>Add to sermon</span>
          </div>
          <span className="sermon-picker-ref">{verseLabel}</span>
          <button type="button" className="sermon-picker-close" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>
        <div className="sermon-picker-list">
          {/* Always a safe landing spot — gather now, sort into a sermon later. */}
          <button
            type="button"
            className="sermon-picker-item sermon-picker-inbox"
            onClick={() => onPick(inbox.id)}
          >
            <span className="sermon-picker-item-title">
              <Archive size={14} /> {inbox.title}
            </span>
            <small>
              {inbox.stops.length} stop{inbox.stops.length === 1 ? '' : 's'} · hold it here until it has a home
            </small>
          </button>

          {grouped.groups.map((g) => (
            <div key={g.series.id} className="sermon-picker-series">
              <span className="sermon-picker-series-cap">{g.series.title}</span>
              {g.sermons.map((s, i) => row(s, i + 1))}
            </div>
          ))}

          {grouped.loose.map((s) => row(s))}

          {sermons.length === 0 && (
            <p className="sermon-picker-empty">
              No sermons yet — park it in "Saved for later" or start one below.
            </p>
          )}
        </div>
        <button type="button" className="sermon-picker-newbtn" onClick={onCreate}>
          + New sermon
        </button>
      </div>
    </div>
  )
}
