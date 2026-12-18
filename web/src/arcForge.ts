import { arcOutlineEntries, type ArcDoc } from './arcs'
import { loadSermons, updateSermon, type Sermon } from './sermons'

export interface ArcSermonLink {
  sermon: Sermon
  stopIndex: number
}

/** Find the Forge scripture stop currently linked to an arc. The link is
 *  derived from sermon data rather than duplicated onto the arc, so reordering
 *  sermons or reopening the app cannot lose it. */
export function findArcSermonLink(
  userId: string | null | undefined,
  arcId: string,
): ArcSermonLink | null {
  for (const sermon of loadSermons(userId)) {
    const stopIndex = sermon.stops.findIndex((stop) => stop.arcId === arcId)
    if (stopIndex >= 0) return { sermon, stopIndex }
  }
  return null
}

/** Insert the shaped arc structure after its source scripture stop. Existing
 *  generated stops for the same arc are replaced, making repeated imports a
 *  refresh rather than a duplication. Returns the number of outline entries. */
export function importArcIntoSermon(
  userId: string | null | undefined,
  sermonId: string,
  stopIndex: number,
  arc: ArcDoc,
): number {
  const sermon = loadSermons(userId).find((item) => item.id === sermonId)
  const sourceStop = sermon?.stops[stopIndex]
  if (!sermon || !sourceStop?.verseId || sourceStop.arcId !== arc.id) return 0

  const entries = arcOutlineEntries(arc)
  if (!entries.length) return 0

  const stamped = Date.now()
  const generated = entries.map((entry, entryIndex) => ({
    text: entry.text,
    section: entry.section,
    arcImportId: arc.id,
    addedAt: stamped + entryIndex,
  }))
  const cleaned = sermon.stops.filter((stop) => stop.arcImportId !== arc.id)
  const at = cleaned.indexOf(sourceStop)
  if (at < 0) return 0

  const stops = [...cleaned]
  stops.splice(at + 1, 0, ...generated)
  updateSermon(userId, { ...sermon, stops })
  return entries.length
}
