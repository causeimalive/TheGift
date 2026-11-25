import type { ReactNode } from 'react'
import DepthDial from './DepthDial'
import type { DepthLevel } from './depth'

export type EntityDockTab = {
  id: string
  label: string
  icon?: ReactNode
}

/**
 * One dock shell for every entity detail panel — verse study, map places,
 * characters. The hero is entity-specific (slot); the tab strip and card
 * layout are shared so every surface reads as the same component. When
 * depth/onDepthChange are provided, a compact depth dial sits above the
 * tabs so users can retune the level on the fly.
 */
export default function EntityDock({
  hero,
  tabs,
  activeTab,
  onTabChange,
  depth,
  onDepthChange,
  children,
}: {
  hero: ReactNode
  tabs: EntityDockTab[]
  activeTab: string
  onTabChange: (id: string) => void
  depth?: DepthLevel
  onDepthChange?: (level: DepthLevel) => void
  children: ReactNode
}) {
  return (
    <>
      {hero}
      {depth !== undefined && onDepthChange && (
        <DepthDial compact value={depth} onChange={onDepthChange} />
      )}
      {tabs.length > 1 && (
        <div className="dock-tabs" role="tablist" aria-label="Detail sections">
          {tabs.map(({ id, label, icon }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={activeTab === id}
              className={`dock-tab ${activeTab === id ? 'active' : ''}`}
              onClick={() => onTabChange(id)}
            >
              {icon}{label}
            </button>
          ))}
        </div>
      )}
      {children}
    </>
  )
}
