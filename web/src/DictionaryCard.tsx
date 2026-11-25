import { BookOpen } from 'lucide-react'
import { DICT_SOURCES, type DictionaryEntry } from './dictionary'
import { useI18n } from './i18n'

export default function DictionaryCard({ entry }: { entry: DictionaryEntry | null }) {
  const { t } = useI18n()
  if (!entry) return null
  const sources = DICT_SOURCES.filter(({ id }) => entry[id]?.length)
  if (!sources.length) return null
  return (
    <div className="map-list-card place-dict-card">
      <h4>
        <BookOpen size={14} /> {t('dictionaryEntries')}
      </h4>
      {sources.map(({ id, label }) => (
        <details key={id} className="place-dict-entry" open={id !== 'isbe' && id !== 'hastings' && id !== 'schaff'}>
          <summary className="place-dict-source">{label}</summary>
          {entry[id]!.map((text, i) => (
            <p key={i} className="place-dict-text">
              {text}
            </p>
          ))}
        </details>
      ))}
    </div>
  )
}
