import type { ReactNode } from 'react'

export type EntityDockTab = {
  id: string
  label: string
  icon?: ReactNode
}

/**
 * One dock shell for every entity detail panel — verse study, map places,
 * characters. The hero is entity-specific (slot); the tab strip and card
 * layout are shared so every surface reads as the same component.
 */
export default function EntityDock({
  hero,
  tabs,
  activeTab,
  onTabChange,
  children,
}: {
  hero: ReactNode
  tabs: EntityDockTab[]
  activeTab: string
  onTabChange: (id: string) => void
  children: ReactNode
}) {
  return (
    <>
      {hero}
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
