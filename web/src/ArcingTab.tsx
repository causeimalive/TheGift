import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ChevronLeft, ChevronRight, CornerDownRight, GitBranch, Languages, Loader2,
  PenLine, Plus, Scissors, Trash2, X,
} from 'lucide-react'
import { getAllVerses, findVerse, parseVerseReference } from './bible'
import { useI18n } from './i18n'
import type { Verse } from './types'
import {
  ARCS_CHANGED_EVENT, ARC_RELATIONS, arcDocAroundVerse, arcDocFromVerses,
  arcNodeId, arcRelationDef, deleteArc, getArc, getArcs, saveArc, splitVerseText,
  treeifyArcNodes,
  type ArcDoc, type ArcNode, type ArcSeed, type ArcTree,
} from './arcs'
import { findArcSermonLink, importArcIntoSermon } from './arcForge'
import {
  arcVersesFromFetchedText,
  arcVersionAbbr,
  arcVersionDisplay,
  arcVersionSearchText,
  fetchArcChapterVerses,
  loadArcVersionCatalog,
  type ArcVersionEntry,
} from './arcPassages'

function versesInRange(book: string, chapter: number, from: number, to: number, translation?: string): Verse[] {
  return getAllVerses()
    .filter((v) => v.book === book && v.chapter === chapter && v.verse >= from && v.verse <= to
      && (!translation || v.translation === translation))
    .sort((a, b) => a.verse - b.verse)
}

function versesToNodes(verses: Verse[]): ArcNode[] {
  const nodes: ArcNode[] = []
  for (const v of verses) {
    splitVerseText(v.text).forEach((text, i) => {
      nodes.push({ id: arcNodeId(), text, indent: 0, relation: null, verse: i === 0 ? v.verse : undefined })
    })
  }
  return nodes
}

export function ArcingTab({
  userId,
  seed,
  onSeedConsumed,
  onSelectVerse,
  onUseInForge,
  activeArcId,
  onClose,
  embedded = false,
}: {
  userId?: string | null
  seed: ArcSeed | null
  onSeedConsumed: () => void
  onSelectVerse: (id: string) => void
  onUseInForge?: () => void
  activeArcId?: string | null
  onClose?: () => void
  embedded?: boolean
}) {
  const { t } = useI18n()
  const [docs, setDocs] = useState<ArcDoc[]>(() => getArcs(userId))
  const [activeId, setActiveId] = useState<string | null>(() => getArcs(userId)[0]?.id ?? null)
  const [listOpen, setListOpen] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [editId, setEditId] = useState<string | null>(null)
  const [editText, setEditText] = useState('')
  const [splitId, setSplitId] = useState<string | null>(null)
  const [relationFor, setRelationFor] = useState<string | null>(null)
  const [nodeCtx, setNodeCtx] = useState<{ x: number; y: number; id: string } | null>(null)
  const [docCtx, setDocCtx] = useState<{ x: number; y: number; id: string } | null>(null)
  const [forgeNotice, setForgeNotice] = useState<string | null>(null)
  const splitRef = useRef<HTMLTextAreaElement | null>(null)

  useEffect(() => {
    if (!nodeCtx && !docCtx) return
    const close = () => {
      setNodeCtx(null)
      setDocCtx(null)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('pointerdown', close)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('keydown', onKey)
    }
  }, [nodeCtx, docCtx])

  useEffect(() => {
    const reload = () => {
      const next = getArcs(userId)
      setDocs(next)
      setActiveId((cur) => (cur && next.some((d) => d.id === cur) ? cur : next[0]?.id ?? null))
    }
    reload()
    window.addEventListener(ARCS_CHANGED_EVENT, reload)
    return () => window.removeEventListener(ARCS_CHANGED_EVENT, reload)
  }, [userId])

  useEffect(() => {
    if (activeArcId && getArc(userId, activeArcId)) {
      setActiveId(activeArcId)
      return
    }
    if (embedded && activeArcId === null) {
      setActiveId(null)
      setPickerOpen(true)
    }
  }, [activeArcId, userId, embedded])

  // Guided passage picker: a natural reference plus a searchable version catalog.
  const [passageRef, setPassageRef] = useState('John 3:16-21')
  const [versionCatalog, setVersionCatalog] = useState<ArcVersionEntry[]>([])
  const [selectedVersionId, setSelectedVersionId] = useState(-1)
  const [versionQuery, setVersionQuery] = useState('')
  const [versionMenuOpen, setVersionMenuOpen] = useState(false)
  const [pickerBusy, setPickerBusy] = useState(false)
  const [pickerError, setPickerError] = useState('')
  const [versionAddFor, setVersionAddFor] = useState<string | null>(null)
  const [addVersionQuery, setAddVersionQuery] = useState('')
  const [addVersionBusy, setAddVersionBusy] = useState(false)
  const [addVersionError, setAddVersionError] = useState('')

  useEffect(() => {
    let cancelled = false
    void loadArcVersionCatalog((versions) => { if (!cancelled) setVersionCatalog(versions) })
      .then((versions) => { if (!cancelled) setVersionCatalog(versions) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [])

  const doc = useMemo(() => docs.find((d) => d.id === activeId) ?? null, [docs, activeId])
  const forgeLink = useMemo(
    () => (doc ? findArcSermonLink(userId, doc.id) : null),
    [doc, userId],
  )
  const allVerses = useMemo(() => getAllVerses(), [])
  const selectedVersion = useMemo(
    () => versionCatalog.find((version) => version.id === selectedVersionId) ?? null,
    [versionCatalog, selectedVersionId],
  )
  const filteredVersions = useMemo(() => {
    const query = versionQuery.trim().toLowerCase()
    const matches = query
      ? versionCatalog.filter((version) => arcVersionSearchText(version).includes(query))
      : versionCatalog
    return matches.slice(0, query ? 14 : 10)
  }, [versionCatalog, versionQuery])
  const filteredAddVersions = useMemo(() => {
    const query = addVersionQuery.trim().toLowerCase()
    const matches = query
      ? versionCatalog.filter((version) => arcVersionSearchText(version).includes(query))
      : versionCatalog
    return matches.slice(0, query ? 12 : 8)
  }, [versionCatalog, addVersionQuery])

  const tree = useMemo(() => (doc ? treeifyArcNodes(doc.nodes) : []), [doc])

  // Consume a send-to-arc seed: open a linked arc when one is supplied, or
  // build a new doc from the verse and its two chapter neighbours so the
  // clause has immediate context.
  useEffect(() => {
    if (!seed) return
    if (seed.arcId) {
      const linked = getArc(userId, seed.arcId)
      if (linked) {
        setDocs(getArcs(userId))
        setActiveId(linked.id)
      }
      setPickerOpen(false)
      onSeedConsumed()
      return
    }
    const seedVerseIds = seed.verseIds ?? []
    const existing = seedVerseIds.length
      ? getArcs(userId).find((arc) => seedVerseIds.some((id) => arc.verseIds.includes(id)))
      : null
    if (existing) {
      setDocs(getArcs(userId))
      setActiveId(existing.id)
      setPickerOpen(false)
      onSeedConsumed()
      return
    }
    const seedVerse = seedVerseIds.map((id) => findVerse(id)).find((v): v is Verse => !!v)
    if (!seedVerse) { setPickerOpen(false); onSeedConsumed(); return }
    const newDoc = arcDocAroundVerse(seedVerse, allVerses)
    const next = saveArc(userId, newDoc)
    setDocs(next)
    setActiveId(newDoc.id)
    setPickerOpen(false)
    onSeedConsumed()
  }, [seed, allVerses, userId, onSeedConsumed])

  const commitDoc = (next: ArcDoc) => {
    setDocs(saveArc(userId, next))
  }

  const mutateNodes = (fn: (nodes: ArcNode[]) => ArcNode[]) => {
    if (!doc) return
    commitDoc({ ...doc, nodes: fn(doc.nodes) })
  }

  const showForgeNotice = (message: string) => {
    setForgeNotice(message)
    window.setTimeout(() => setForgeNotice((cur) => (cur === message ? null : cur)), 2800)
  }

  const useArcInSermonOutline = () => {
    if (!doc || !forgeLink) return
    const count = importArcIntoSermon(userId, forgeLink.sermon.id, forgeLink.stopIndex, doc)
    if (count > 0) {
      onUseInForge?.()
      return
    }
    showForgeNotice('Shape the passage first — indent a phrase, assign a relation, split a phrase, or add an annotation. Untouched context stays here.')
  }

  const updateNode = (id: string, patch: Partial<ArcNode>) => {
    mutateNodes((nodes) => nodes.map((n) => (n.id === id ? { ...n, ...patch } : n)))
  }



  const indentNode = (id: string) => {
    mutateNodes((nodes) => {
      const i = nodes.findIndex((n) => n.id === id)
      if (i <= 0) return nodes
      const max = nodes[i - 1].indent + 1
      return nodes.map((n, j) => (j === i ? { ...n, indent: Math.min(n.indent + 1, max) } : n))
    })
  }

  const outdentNode = (id: string) => {
    mutateNodes((nodes) => nodes.map((n) => (n.id === id ? { ...n, indent: Math.max(0, n.indent - 1) } : n)))
  }

  const deleteNode = (id: string) => {
    mutateNodes((nodes) => nodes.filter((n) => n.id !== id))
    if (editId === id) { setEditId(null); setRelationFor(null) }
    if (splitId === id) setSplitId(null)
  }

  const mergeDown = (id: string) => {
    mutateNodes((nodes) => {
      const i = nodes.findIndex((n) => n.id === id)
      if (i < 0 || i >= nodes.length - 1) return nodes
      const primaryTranslation = doc?.translation ?? 'kjv'
      const currentTranslation = nodes[i].translation ?? primaryTranslation
      const nextTranslation = nodes[i + 1].translation ?? primaryTranslation
      if (currentTranslation !== nextTranslation) return nodes
      const merged = `${nodes[i].text.replace(/\s+$/, '')} ${nodes[i + 1].text.replace(/^\s+/, '')}`
      const next = [...nodes]
      next[i] = {
        ...nodes[i],
        text: merged,
        verse: nodes[i].verse ?? nodes[i + 1].verse,
        edited: true,
        annotation: [nodes[i].annotation, nodes[i + 1].annotation].filter(Boolean).join('\n') || undefined,
      }
      next.splice(i + 1, 1)
      return next
    })
  }

  const startSplit = (node: ArcNode) => {
    setSplitId(node.id)
    setEditId(null)
    setRelationFor(null)
  }

  const splitAtCursor = (id: string) => {
    const area = splitRef.current
    const node = doc?.nodes.find((n) => n.id === id)
    if (!area || !node) return
    const pos = area.selectionStart
    const before = node.text.slice(0, pos).trim()
    const after = node.text.slice(pos).trim()
    if (!before || !after) return
    mutateNodes((nodes) => {
      const i = nodes.findIndex((n) => n.id === id)
      const fresh: ArcNode = { id: arcNodeId(), text: after, indent: node.indent, relation: null, translation: node.translation, edited: true }
      const next = [...nodes]
      next[i] = { ...nodes[i], text: before, edited: true }
      next.splice(i + 1, 0, fresh)
      return next
    })
    setSplitId(null)
  }

  const startEdit = (node: ArcNode) => {
    setEditId(node.id)
    setEditText(node.annotation ?? '')
    setRelationFor(null)
    setSplitId(null)
  }

  const commitEdit = () => {
    if (editId) {
      const annotation = editText.trim()
      updateNode(editId, { annotation: annotation || undefined })
    }
    setEditId(null)
  }

  const extendedArcDoc = async (base: ArcDoc, dir: 'prev' | 'next'): Promise<ArcDoc | null> => {
    const target = dir === 'prev' ? base.fromVerse - 1 : base.toVerse + 1
    const local = versesInRange(base.book, base.chapter, target, target)
    if (!local.length) return null

    let verses = local
    if (base.translation !== 'kjv') {
      const version = versionCatalog.find((entry) => arcVersionAbbr(entry) === base.translation.toLowerCase())
      if (!version) return null
      try {
        const chapter = await fetchArcChapterVerses(version, base.book, base.chapter)
        verses = arcVersesFromFetchedText(local, chapter, base.translation)
      } catch {
        return null
      }
      if (!verses.length) return null
    }

    const fresh = versesToNodes(verses)
    return {
      ...base,
      fromVerse: dir === 'prev' ? target : base.fromVerse,
      toVerse: dir === 'next' ? target : base.toVerse,
      verseIds: dir === 'prev' ? [local[0].id, ...base.verseIds] : [...base.verseIds, local[0].id],
      nodes: dir === 'prev' ? [...fresh, ...base.nodes] : [...base.nodes, ...fresh],
      reference: `${base.bookName} ${base.chapter}:${dir === 'prev' ? target : base.fromVerse}–${dir === 'next' ? target : base.toVerse}`,
    }
  }

  const extendPassage = (dir: 'prev' | 'next') => {
    if (!doc) return
    void extendedArcDoc(doc, dir).then((next) => { if (next) commitDoc(next) })
  }

  const createFromPicker = async () => {
    const localRange = parseVerseReference(passageRef)
    if (!localRange?.length) {
      setPickerError('Enter a passage like “John 3:16-21”, “Psalm 23”, or “Romans 8:28-30”.')
      return
    }
    if (!selectedVersion) {
      setPickerError(versionCatalog.length ? 'Choose a Bible version first.' : 'Versions are still loading — try again in a moment.')
      return
    }

    setPickerBusy(true)
    setPickerError('')
    try {
      const first = localRange[0]
      const translation = arcVersionAbbr(selectedVersion)
      const chapter = await fetchArcChapterVerses(selectedVersion, first.book, first.chapter)
      const verses = arcVersesFromFetchedText(localRange, chapter, translation)
      if (!verses.length) throw new Error(`${arcVersionDisplay(selectedVersion)} did not include that passage.`)
      const newDoc = arcDocFromVerses(verses)
      setDocs(saveArc(userId, newDoc))
      setActiveId(newDoc.id)
      setPickerOpen(false)
    } catch (error) {
      setPickerError(error instanceof Error ? error.message : 'That passage could not be loaded in the selected version.')
    } finally {
      setPickerBusy(false)
    }
  }

  const verseNumberForNode = (target: ArcNode): number | null => {
    if (!doc) return null
    const index = doc.nodes.findIndex((node) => node.id === target.id)
    if (index < 0) return null
    for (let i = index; i >= 0; i -= 1) {
      if (doc.nodes[i].verse != null) return doc.nodes[i].verse ?? null
    }
    return null
  }

  const nodeTranslation = (node: ArcNode): string => node.translation ?? doc?.translation ?? 'kjv'

  const translationsForVerse = (verseNumber: number): Set<string> => {
    if (!doc) return new Set()
    const translations = new Set<string>()
    let currentVerse: number | null = null
    for (const node of doc.nodes) {
      if (node.verse != null) currentVerse = node.verse
      if (currentVerse === verseNumber) translations.add(nodeTranslation(node).toLowerCase())
    }
    return translations
  }

  const addVerseInVersion = async (node: ArcNode, version: ArcVersionEntry) => {
    if (!doc) return
    const verseNumber = verseNumberForNode(node)
    if (!verseNumber) return
    setAddVersionBusy(true)
    setAddVersionError('')
    try {
      const translation = arcVersionAbbr(version)
      const chapter = await fetchArcChapterVerses(version, doc.book, doc.chapter)
      const source = chapter.find((entry) => entry.verse === verseNumber)
      if (!source) throw new Error(`${arcVersionDisplay(version)} does not include verse ${verseNumber}.`)
      const fresh = splitVerseText(source.text).map((text, index): ArcNode => ({
        id: arcNodeId(),
        text,
        indent: 0,
        relation: null,
        verse: index === 0 ? verseNumber : undefined,
        translation,
      }))
      mutateNodes((nodes) => {
        const index = nodes.findIndex((entry) => entry.id === node.id)
        if (index < 0) return nodes
        let currentVerse: number | null = null
        let insertAt = index + 1
        nodes.forEach((entry, entryIndex) => {
          if (entry.verse != null) currentVerse = entry.verse
          if (currentVerse === verseNumber) insertAt = entryIndex + 1
        })
        const next = [...nodes]
        next.splice(insertAt, 0, ...fresh)
        return next
      })
      setVersionAddFor(null)
      setAddVersionQuery('')
    } catch (error) {
      setAddVersionError(error instanceof Error ? error.message : 'That version could not be loaded for this verse.')
    } finally {
      setAddVersionBusy(false)
    }
  }

  const renderNode = (entry: ArcTree, depth: number) => {
    const { node, children } = entry
    const rel = arcRelationDef(node.relation)
    const editing = editId === node.id
    const splitting = splitId === node.id
    return (
      <div key={node.id} className="arc-node">
        <div
          className={`arc-row ${editing || splitting ? 'editing' : ''}`}
          onContextMenu={(e) => {
            e.preventDefault()
            setNodeCtx({ x: e.clientX, y: e.clientY, id: node.id })
          }}
        >
          {node.verse != null && (
            <span className="arc-verse">
              {node.verse}
              {node.translation && node.translation !== doc?.translation && (
                <em>{node.translation.toUpperCase()}</em>
              )}
            </span>
          )}
          <button
            className={`arc-rel arc-rel-${rel?.group ?? 'none'}`}
            title={rel ? `${rel.name} — ${rel.hint}` : t('arcSetRelation')}
            onClick={() => { setRelationFor(relationFor === node.id ? null : node.id); setEditId(null) }}
          >
            {rel ? rel.code : '·'}
          </button>
          {splitting ? (
            <div className="arc-edit arc-split-editor">
              <textarea
                ref={splitRef}
                value={node.text}
                readOnly
                rows={Math.max(1, Math.ceil(node.text.length / 60))}
                autoFocus
                aria-label="Scripture phrase split point selector"
                onKeyDown={(e) => { if (e.key === 'Escape') setSplitId(null) }}
              />
              <div className="arc-edit-actions">
                <button onClick={() => splitAtCursor(node.id)} title={t('arcSplit')}><Scissors size={13} /> Split here</button>
                <button onClick={() => setSplitId(null)} title={t('cancel')}><X size={13} /> {t('cancel')}</button>
              </div>
              <small className="arc-split-hint">Scripture stays unchanged — place the cursor where the phrase should divide.</small>
            </div>
          ) : (
            <div className="arc-textwrap">
              <span className="arc-text">{node.text || <em className="arc-text-empty">{t('arcEmptyNode')}</em>}</span>
              {editing ? (
                <div className="arc-annotation-edit">
                  <textarea
                    value={editText}
                    onChange={(e) => setEditText(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) commitEdit(); if (e.key === 'Escape') setEditId(null) }}
                    rows={Math.max(2, Math.ceil(editText.length / 70))}
                    placeholder="Add your observation about this phrase — not a revision of the scripture text…"
                    aria-label="Phrase annotation"
                    autoFocus
                  />
                  <div className="arc-edit-actions">
                    <button onClick={commitEdit} title={t('done')}>{t('done')}</button>
                    <button onClick={() => setEditId(null)} title={t('cancel')}><X size={13} /></button>
                  </div>
                </div>
              ) : node.annotation ? (
                <button type="button" className="arc-annotation" onClick={() => startEdit(node)}>
                  {node.annotation}
                </button>
              ) : null}
            </div>
          )}
          {!editing && !splitting && (
            <span className="arc-row-actions">
              <button onClick={() => startEdit(node)} title="Add or edit annotation"><PenLine size={13} /></button>
              <button
                onClick={() => {
                  setVersionAddFor(versionAddFor === node.id ? null : node.id)
                  setAddVersionError('')
                  setAddVersionQuery('')
                }}
                title="Add this verse in another version"
              >
                <Languages size={13} />
              </button>
              <button onClick={() => startSplit(node)} title={t('arcSplit')}><Scissors size={13} /></button>
              <button onClick={() => outdentNode(node.id)} title={t('arcOutdent')} disabled={node.indent === 0}><ChevronLeft size={13} /></button>
              <button onClick={() => indentNode(node.id)} title={t('arcIndent')}><ChevronRight size={13} /></button>
              <button onClick={() => mergeDown(node.id)} title={t('arcMerge')}><CornerDownRight size={13} /></button>
              <button onClick={() => deleteNode(node.id)} title={t('arcDelete')}><Trash2 size={13} /></button>
            </span>
          )}
          {relationFor === node.id && (
            <div className="arc-palette" role="menu">
              {ARC_RELATIONS.map((r) => (
                <button
                  key={r.id}
                  className={`arc-palette-item arc-rel-${r.group} ${node.relation === r.id ? 'active' : ''}`}
                  onClick={() => { updateNode(node.id, { relation: r.id }); setRelationFor(null) }}
                >
                  <span className="arc-palette-code">{r.code}</span>
                  <span className="arc-palette-name">{r.name}</span>
                  <span className="arc-palette-hint">{r.hint}</span>
                </button>
              ))}
              <button className="arc-palette-item" onClick={() => { updateNode(node.id, { relation: null }); setRelationFor(null) }}>
                <span className="arc-palette-code">—</span>
                <span className="arc-palette-name">{t('arcNoRelation')}</span>
              </button>
            </div>
          )}
        </div>
        {versionAddFor === node.id && (() => {
          const verseNumber = verseNumberForNode(node)
          const present = verseNumber ? translationsForVerse(verseNumber) : new Set<string>()
          return (
            <div className="arc-version-add">
              <div className="arc-version-add-head">
                <Languages size={14} />
                <strong>Add verse {verseNumber ?? ''} in another version</strong>
                <button type="button" onClick={() => setVersionAddFor(null)} aria-label="Close version picker"><X size={13} /></button>
              </div>
              <input
                value={addVersionQuery}
                onChange={(e) => setAddVersionQuery(e.target.value)}
                placeholder={`Search ${versionCatalog.length || 'all'} versions — NIV, CSB, NLT, NASB…`}
                aria-label="Search Bible versions"
                autoFocus
              />
              <div className="arc-version-add-list">
                {filteredAddVersions.map((version) => {
                  const abbr = arcVersionAbbr(version)
                  const alreadyAdded = present.has(abbr.toLowerCase())
                  return (
                    <button
                      key={version.id}
                      type="button"
                      disabled={alreadyAdded || addVersionBusy}
                      onClick={() => void addVerseInVersion(node, version)}
                    >
                      <strong>{(version.localized_abbreviation || version.abbreviation || '').toUpperCase()}</strong>
                      <span>{version.localized_title || version.title}</span>
                      {alreadyAdded && <em>added</em>}
                    </button>
                  )
                })}
                {!filteredAddVersions.length && <div className="arc-version-empty">No versions match that search.</div>}
              </div>
              {addVersionBusy && <div className="arc-version-status"><Loader2 size={13} className="spin" /> Loading verse…</div>}
              {addVersionError && <div className="arc-version-error">{addVersionError}</div>}
            </div>
          )
        })()}
        {children.length > 0 && (
          <div className="arc-children">
            {children.map((c) => renderNode(c, depth + 1))}
          </div>
        )}
      </div>
    )
  }

  return (
    <div className={`arcing-tab${embedded ? ' embedded' : ''}`}>
      <div className="arcing-toolbar">
        <button
          className="arcing-docbtn"
          onClick={() => setListOpen((o) => !o)}
          onContextMenu={(e) => {
            if (!doc) return
            e.preventDefault()
            setDocCtx({ x: e.clientX, y: e.clientY, id: doc.id })
          }}
          title={t('arcDocs')}
        >
          <GitBranch size={15} />
          <span>{doc ? doc.reference : t('arcUntitled')}</span>
        </button>
        <button className="arcing-new" onClick={() => setPickerOpen((o) => !o)}>
          <Plus size={14} /> {t('arcNew')}
        </button>
        {doc && forgeLink && (
          <button
            className="arcing-useforge"
            onClick={useArcInSermonOutline}
            title={`Insert the shaped passage logic into “${forgeLink.sermon.title}”`}
          >
            Use in sermon outline
          </button>
        )}
        {doc && (
          <>
            <span className="arcing-spacer" />
            <button className="arcing-extend" onClick={() => extendPassage('prev')} disabled={doc.fromVerse <= 1} title={t('arcExtendPrev')}>−v</button>
            <button className="arcing-extend" onClick={() => extendPassage('next')} title={t('arcExtendNext')}>+v</button>
            <button className="arcing-jump" onClick={() => onSelectVerse(doc.verseIds[0])} title={t('arcOpenVerse')}>
              <PenLine size={13} />
            </button>
            <button
              className="arcing-delete"
              onClick={() => {
                const next = deleteArc(userId, doc.id)
                setDocs(next)
                setActiveId(next[0]?.id ?? null)
              }}
              title={t('arcDeleteDoc')}
            >
              <Trash2 size={13} />
            </button>
          </>
        )}
        {!doc && onClose && <span className="arcing-spacer" />}
        {onClose && (
          <button className="arcing-close" onClick={onClose} title="Close passage study" aria-label="Close passage study">
            <X size={14} />
          </button>
        )}
      </div>

      {forgeNotice && <div className="arcing-forge-notice">{forgeNotice}</div>}
      {doc && <div className="arcing-workspace-hint">{t('arcWorkspaceHint')}</div>}

      {listOpen && (
        <div className="arcing-doclist">
          {docs.length === 0 && <div className="arcing-doclist-empty">{t('arcNoDocs')}</div>}
          {docs.map((d) => (
            <button
              key={d.id}
              className={`arcing-docitem ${d.id === activeId ? 'active' : ''}`}
              onClick={() => { setActiveId(d.id); setListOpen(false) }}
              onContextMenu={(e) => {
                e.preventDefault()
                e.stopPropagation()
                setDocCtx({ x: e.clientX, y: e.clientY, id: d.id })
              }}
            >
              <span className="arcing-docitem-ref">{d.reference}</span>
              <span className="arcing-docitem-meta">{d.nodes.length} {t('arcPhrases')}</span>
            </button>
          ))}
        </div>
      )}

      {pickerOpen && (
        <div className="arcing-picker arc-picker-guided">
          <div className="arc-picker-head">
            <div>
              <strong>Start a passage study</strong>
              <small>Type the passage naturally, then choose any available version.</small>
            </div>
            <button type="button" onClick={() => setPickerOpen(false)} aria-label="Close passage picker"><X size={14} /></button>
          </div>

          <label className="arc-picker-field">
            <span>Passage</span>
            <input
              value={passageRef}
              onChange={(e) => { setPassageRef(e.target.value); setPickerError('') }}
              onKeyDown={(e) => { if (e.key === 'Enter') void createFromPicker() }}
              placeholder="John 3:16-21, Psalm 23, Romans 8:28-30…"
              aria-label="Passage reference"
            />
          </label>
          <div className="arc-picker-examples" aria-label="Example passages">
            {['John 3:16-21', 'Psalm 23', 'Romans 8:28-30'].map((example) => (
              <button key={example} type="button" onClick={() => setPassageRef(example)}>{example}</button>
            ))}
          </div>

          <div className="arc-picker-field arc-picker-version">
            <span>Version</span>
            <div className="arc-picker-selected">
              <Languages size={14} />
              <strong>{selectedVersion ? arcVersionDisplay(selectedVersion) : versionCatalog.length ? 'Choose a version' : 'Loading versions…'}</strong>
              {versionCatalog.length > 0 && <small>{versionCatalog.length} available</small>}
            </div>
            <input
              value={versionQuery}
              onChange={(e) => { setVersionQuery(e.target.value); setVersionMenuOpen(true) }}
              onFocus={() => setVersionMenuOpen(true)}
              placeholder="Search versions — NIV, CSB, NLT, NASB, español…"
              aria-label="Search Bible versions"
            />
            {versionMenuOpen && (
              <div className="arc-version-menu" role="listbox">
                {filteredVersions.map((version) => (
                  <button
                    key={version.id}
                    type="button"
                    className={version.id === selectedVersionId ? 'active' : ''}
                    onClick={() => {
                      setSelectedVersionId(version.id)
                      setVersionQuery('')
                      setVersionMenuOpen(false)
                      setPickerError('')
                    }}
                  >
                    <strong>{(version.localized_abbreviation || version.abbreviation || '').toUpperCase()}</strong>
                    <span>{version.localized_title || version.title}</span>
                    {version.language_tag && <small>{version.language_tag}</small>}
                  </button>
                ))}
                {!filteredVersions.length && <div className="arc-version-empty">No versions match that search.</div>}
                {!versionCatalog.length && <div className="arc-version-empty"><Loader2 size={13} className="spin" /> Loading the version catalog…</div>}
                {versionCatalog.length > 0 && <div className="arc-version-note">Type to search all {versionCatalog.length} versions.</div>}
              </div>
            )}
          </div>

          {pickerError && <div className="arc-picker-error">{pickerError}</div>}
          <button
            type="button"
            className="arcing-picker-go"
            onClick={() => void createFromPicker()}
            disabled={pickerBusy || !passageRef.trim() || !selectedVersion}
          >
            {pickerBusy ? <Loader2 size={15} className="spin" /> : <Plus size={15} />}
            <span>{pickerBusy ? 'Loading passage…' : t('arcCreate')}</span>
          </button>
        </div>
      )}

      {!doc ? (
        <div className="arcing-empty">
          <GitBranch size={36} />
          <h4>{t('arcEmptyTitle')}</h4>
          <p>{t('arcEmptyHint')}</p>
        </div>
      ) : doc.nodes.length === 0 ? (
        <div className="arcing-empty">
          <Loader2 size={20} className="spin" />
        </div>
      ) : (
        <div className="arc-canvas">
          <div className="arc-docref">{doc.reference} <span className="arc-docref-tr">{doc.translation.toUpperCase()}</span></div>
          {tree.map((entry) => renderNode(entry, 0))}
        </div>
      )}

      {docCtx &&
        (() => {
          const target = docs.find((d) => d.id === docCtx.id)
          if (!target) return null
          const close = () => setDocCtx(null)
          const mx = Math.min(docCtx.x, window.innerWidth - 245)
          const my = Math.min(docCtx.y, window.innerHeight - 300)
          const extendTarget = (dir: 'prev' | 'next') => {
            void extendedArcDoc(target, dir).then((nextDoc) => {
              if (!nextDoc) return
              setDocs(saveArc(userId, nextDoc))
              setActiveId(nextDoc.id)
            })
          }
          return (
            <>
              <div className="arc-ctx-backdrop" onPointerDown={close} />
              <div
                className="wf-ctx-menu arc-doc-ctx"
                style={{ top: Math.max(8, my), left: Math.max(8, mx) }}
                role="menu"
                onPointerDown={(e) => e.stopPropagation()}
              >
                <div className="wf-ctx-ref">{target.reference}</div>
                <button
                  type="button"
                  onClick={() => {
                    setActiveId(target.id)
                    close()
                  }}
                >
                  Open arc
                </button>
                {target.verseIds[0] && (
                  <button
                    type="button"
                    onClick={() => {
                      onSelectVerse(target.verseIds[0])
                      close()
                    }}
                  >
                    Open source verse
                  </button>
                )}
                <div className="wf-ctx-ref">Passage</div>
                <button
                  type="button"
                  disabled={target.fromVerse <= 1}
                  onClick={() => {
                    extendTarget('prev')
                    close()
                  }}
                >
                  Extend one verse earlier
                </button>
                <button
                  type="button"
                  onClick={() => {
                    extendTarget('next')
                    close()
                  }}
                >
                  Extend one verse later
                </button>
                <button
                  type="button"
                  className="wf-ctx-danger"
                  onClick={() => {
                    const next = deleteArc(userId, target.id)
                    setDocs(next)
                    setActiveId(next[0]?.id ?? null)
                    close()
                  }}
                >
                  Delete arc
                </button>
              </div>
            </>
          )
        })()}

      {nodeCtx && doc &&
        (() => {
          const nodeIndex = doc.nodes.findIndex((n) => n.id === nodeCtx.id)
          const node = nodeIndex >= 0 ? doc.nodes[nodeIndex] : null
          if (!node) return null
          const close = () => setNodeCtx(null)
          const mx = Math.min(nodeCtx.x, window.innerWidth - 340)
          const my = Math.min(nodeCtx.y, window.innerHeight - 430)
          const copyPhrase = () => {
            void navigator.clipboard?.writeText(node.text).catch(() => {})
          }
          return (
            <>
              <div className="arc-ctx-backdrop" onPointerDown={close} />
              <div
                className="wf-ctx-menu arc-node-ctx"
                style={{ top: Math.max(8, my), left: Math.max(8, mx) }}
                role="menu"
                onPointerDown={(e) => e.stopPropagation()}
              >
                <div className="wf-ctx-ref">
                  Phrase · {node.text ? `${node.text.slice(0, 48)}${node.text.length > 48 ? '…' : ''}` : t('arcEmptyNode')}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    startEdit(node)
                    close()
                  }}
                >
                  {node.annotation ? 'Edit annotation' : 'Add annotation'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    startSplit(node)
                    close()
                  }}
                >
                  Split phrase without changing scripture
                </button>
                <button
                  type="button"
                  onClick={() => {
                    copyPhrase()
                    close()
                  }}
                >
                  Copy phrase
                </button>
                <div className="wf-ctx-ref">Structure</div>
                <button
                  type="button"
                  disabled={node.indent === 0}
                  onClick={() => {
                    outdentNode(node.id)
                    close()
                  }}
                >
                  Outdent
                </button>
                <button
                  type="button"
                  disabled={nodeIndex <= 0 || node.indent >= doc.nodes[nodeIndex - 1].indent + 1}
                  onClick={() => {
                    indentNode(node.id)
                    close()
                  }}
                >
                  Indent
                </button>
                <button
                  type="button"
                  disabled={nodeIndex < 0 || nodeIndex >= doc.nodes.length - 1}
                  onClick={() => {
                    mergeDown(node.id)
                    close()
                  }}
                >
                  Merge with next phrase
                </button>
                <div className="wf-ctx-ref">Logical relation</div>
                <div className="arc-ctx-relgrid">
                  {ARC_RELATIONS.map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      className={`arc-ctx-rel arc-rel-${r.group}${node.relation === r.id ? ' active' : ''}`}
                      title={r.hint}
                      onClick={() => {
                        updateNode(node.id, { relation: r.id })
                        close()
                      }}
                    >
                      {r.code} · {r.name}
                    </button>
                  ))}
                  <button
                    type="button"
                    className={`arc-ctx-rel${node.relation ? '' : ' active'}`}
                    onClick={() => {
                      updateNode(node.id, { relation: null })
                      close()
                    }}
                  >
                    — · {t('arcNoRelation')}
                  </button>
                </div>
                <button
                  type="button"
                  className="wf-ctx-danger"
                  onClick={() => {
                    deleteNode(node.id)
                    close()
                  }}
                >
                  Delete phrase
                </button>
              </div>
            </>
          )
        })()}
    </div>
  )
}
