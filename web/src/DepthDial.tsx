import { DEPTH_LEVELS, type DepthLevel } from './depth'

export default function DepthDial({
  value,
  onChange,
  compact = false,
}: {
  value: DepthLevel
  onChange: (level: DepthLevel) => void
  compact?: boolean
}) {
  return (
    <div className={`depth-dial ${compact ? 'compact' : ''}`} role="radiogroup" aria-label="Study depth">
      {DEPTH_LEVELS.map(({ level, label, blurb }) => (
        <button
          key={level}
          type="button"
          role="radio"
          aria-checked={value === level}
          className={`depth-dial-step ${value === level ? 'active' : ''}`}
          title={`${label} — ${blurb}`}
          onClick={() => onChange(level)}
        >
          <span className="depth-dial-num">{level}</span>
          {!compact && <span className="depth-dial-label">{label}</span>}
        </button>
      ))}
    </div>
  )
}
