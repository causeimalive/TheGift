import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ChevronLeft, ChevronRight, CornerDownRight, GitBranch, Loader2,
  PenLine, Plus, Scissors, Trash2, X,
} from 'lucide-react'
import { getAllVerses, findVerse } from './bible'
import { useI18n } from './i18n'
import type { Verse } from './types'
import {
  ARC_RELATIONS, arcDocFromVerses, arcNodeId, arcRelationDef, deleteArc,
  getArcs, saveArc, splitVerseText, treeifyArcNodes,
  type ArcDoc, type ArcNode, type ArcSeed, type ArcTree,
} from './arcs'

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
  seed,
  onSeedConsumed,
  onSelectVerse,
}: {
  seed: ArcSeed | null
  onSeedConsumed: () => void
  onSelectVerse: (id: string) => void
}) {
  const { t } = useI18n()
  const [docs, setDocs] = useState<ArcDoc[]>(() => getArcs())
  const [activeId, setActiveId] = useState<string | null>(() => getArcs()[0]?.id ?? null)
  const [listOpen, setListOpen] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [editId, setEditId] = useState<string | null>(null)
  const [editText, setEditText] = useState('')
  const [relationFor, setRelationFor] = useState<string | null>(null)
  const editRef = useRef<HTMLTextAreaElement | null>(null)

  // New-arc passage picker state
  const [pBook, setPBook] = useState('')
  const [pChapter, setPChapter] = useState(1)
  const [pFrom, setPFrom] = useState(1)
  const [pTo, setPTo] = useState(1)
  const [pTranslation, setPTranslation] = useState('')

  const doc = useMemo(() => docs.find((d) => d.id === activeId) ?? null, [docs, activeId])
  const allVerses = useMemo(() => getAllVerses(), [])
  const books = useMemo(() => {
    const seen = new Map<string, string>()
    for (const v of allVerses) if (!seen.has(v.book)) seen.set(v.book, v.bookName)
    return Array.from(seen, ([code, name]) => ({ code, name }))
  }, [allVerses])
  const chapters = useMemo(
    () => Array.from(new Set(allVerses.filter((v) => v.book === pBook).map((v) => v.chapter))).sort((a, b) => a - b),
    [allVerses, pBook],
  )
  const chapterVerses = useMemo(
    () => allVerses.filter((v) => v.book === pBook && v.chapter === pChapter),
    [allVerses, pBook, pChapter],
  )
  const chapterTranslations = useMemo(
    () => Array.from(new Set(chapterVerses.map((v) => v.translation))).sort(),
    [chapterVerses],
  )
  const verseNums = useMemo(
    () => Array.from(new Set(chapterVerses.filter((v) => !pTranslation || v.translation === pTranslation).map((v) => v.verse))).sort((a, b) => a - b),
    [chapterVerses, pTranslation],
  )

  const tree = useMemo(() => (doc ? treeifyArcNodes(doc.nodes) : []), [doc])

  // Consume a send-to-arc seed: build a new doc from the verse and its two
  // chapter neighbours so the clause has immediate context.
  useEffect(() => {
    if (!seed) return
    const seedVerse = seed.verseIds.map((id) => findVerse(id)).find((v): v is Verse => !!v)
    if (!seedVerse) { onSeedConsumed(); return }
    const neighbours = allVerses.filter(
      (v) => v.book === seedVerse.book && v.chapter === seedVerse.chapter
        && v.translation === seedVerse.translation && v.verse >= seedVerse.verse - 1 && v.verse <= seedVerse.verse + 1,
    ).sort((a, b) => a.verse - b.verse)
    const newDoc = arcDocFromVerses(neighbours.length ? neighbours : [seedVerse])
    const next = saveArc(newDoc)
    setDocs(next)
    setActiveId(newDoc.id)
    onSeedConsumed()
  }, [seed, allVerses, onSeedConsumed])

  const commitDoc = (next: ArcDoc) => {
    setDocs(saveArc(next))
  }

  const mutateNodes = (fn: (nodes: ArcNode[]) => ArcNode[]) => {
    if (!doc) return
    commitDoc({ ...doc, nodes: fn(doc.nodes) })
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
  }

  const addNodeAfter = (id: string | null) => {
    const freshId = arcNodeId()
    mutateNodes((nodes) => {
      const i = id ? nodes.findIndex((n) => n.id === id) : nodes.length - 1
      const fresh: ArcNode = { id: freshId, text: '', indent: i >= 0 ? nodes[i].indent : 0, relation: null }
      const next = [...nodes]
      next.splice(i + 1, 0, fresh)
      return next
    })
    setEditId(freshId)
    setEditText('')
  }

  const mergeDown = (id: string) => {
    mutateNodes((nodes) => {
      const i = nodes.findIndex((n) => n.id === id)
      if (i < 0 || i >= nodes.length - 1) return nodes
      const merged = `${nodes[i].text.replace(/\s+$/, '')} ${nodes[i + 1].text.replace(/^\s+/, '')}`
      const next = [...nodes]
      next[i] = { ...nodes[i], text: merged, verse: nodes[i].verse ?? nodes[i + 1].verse }
      next.splice(i + 1, 1)
      return next
    })
  }

  const splitAtCursor = (id: string) => {
    const area = editRef.current
    const node = doc?.nodes.find((n) => n.id === id)
    if (!area || !node) return
    const pos = area.selectionStart
    const before = node.text.slice(0, pos).trim()
    const after = node.text.slice(pos).trim()
    if (!before || !after) return
    mutateNodes((nodes) => {
      const i = nodes.findIndex((n) => n.id === id)
      const fresh: ArcNode = { id: arcNodeId(), text: after, indent: node.indent, relation: null }
      const next = [...nodes]
      next[i] = { ...nodes[i], text: before }
      next.splice(i + 1, 0, fresh)
      return next
    })
    setEditId(null)
  }

  const startEdit = (node: ArcNode) => {
    setEditId(node.id)
    setEditText(node.text)
    setRelationFor(null)
  }

  const commitEdit = () => {
    if (editId) updateNode(editId, { text: editText.trim() })
    setEditId(null)
  }

  const extendPassage = (dir: 'prev' | 'next') => {
    if (!doc) return
    const target = dir === 'prev' ? doc.fromVerse - 1 : doc.toVerse + 1
    const found = versesInRange(doc.book, doc.chapter, target, target, doc.translation)
    if (!found.length) return
    const fresh = versesToNodes(found)
    commitDoc({
      ...doc,
      fromVerse: dir === 'prev' ? target : doc.fromVerse,
      toVerse: dir === 'next' ? target : doc.toVerse,
      verseIds: dir === 'prev' ? [found[0].id, ...doc.verseIds] : [...doc.verseIds, found[0].id],
      nodes: dir === 'prev' ? [...fresh, ...doc.nodes] : [...doc.nodes, ...fresh],
      reference: `${doc.bookName} ${doc.chapter}:${dir === 'prev' ? target : doc.fromVerse}–${dir === 'next' ? target : doc.toVerse}`,
    })
  }

  const createFromPicker = () => {
    const verses = versesInRange(pBook, pChapter, pFrom, pTo, pTranslation || undefined)
    if (!verses.length) return
    const newDoc = arcDocFromVerses(verses)
    setDocs(saveArc(newDoc))
    setActiveId(newDoc.id)
    setPickerOpen(false)
  }

  const renderNode = (entry: ArcTree, depth: number) => {
    const { node, children } = entry
    const rel = arcRelationDef(node.relation)
    const editing = editId === node.id
    return (
      <div key={node.id} className="arc-node">
        <div className={`arc-row ${editing ? 'editing' : ''}`}>
          {node.verse != null && <span className="arc-verse">{node.verse}</span>}
          <button
            className={`arc-rel arc-rel-${rel?.group ?? 'none'}`}
            title={rel ? `${rel.name} — ${rel.hint}` : t('arcSetRelation')}
            onClick={() => { setRelationFor(relationFor === node.id ? null : node.id); setEditId(null) }}
          >
            {rel ? rel.code : '·'}
          </button>
          {editing ? (
            <div className="arc-edit">
              <textarea
                ref={editRef}
                value={editText}
                onChange={(e) => setEditText(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) commitEdit(); if (e.key === 'Escape') setEditId(null) }}
                rows={Math.max(1, Math.ceil(editText.length / 60))}
                autoFocus
              />
              <div className="arc-edit-actions">
                <button onClick={() => splitAtCursor(node.id)} title={t('arcSplit')}><Scissors size={13} /></button>
                <button onClick={commitEdit} title={t('done')}>{t('done')}</button>
                <button onClick={() => setEditId(null)} title={t('cancel')}><X size={13} /></button>
              </div>
            </div>
          ) : (
            <span className="arc-text" onClick={() => startEdit(node)}>{node.text || <em className="arc-text-empty">{t('arcEmptyNode')}</em>}</span>
          )}
          {!editing && (
            <span className="arc-row-actions">
              <button onClick={() => outdentNode(node.id)} title={t('arcOutdent')} disabled={node.indent === 0}><ChevronLeft size={13} /></button>
              <button onClick={() => indentNode(node.id)} title={t('arcIndent')}><ChevronRight size={13} /></button>
              <button onClick={() => mergeDown(node.id)} title={t('arcMerge')}><CornerDownRight size={13} /></button>
              <button onClick={() => addNodeAfter(node.id)} title={t('arcAdd')}><Plus size={13} /></button>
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
        {children.length > 0 && (
          <div className="arc-children">
            {children.map((c) => renderNode(c, depth + 1))}
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="arcing-tab">
      <div className="arcing-toolbar">
        <button className="arcing-docbtn" onClick={() => setListOpen((o) => !o)} title={t('arcDocs')}>
          <GitBranch size={15} />
          <span>{doc ? doc.reference : t('arcUntitled')}</span>
        </button>
        <button className="arcing-new" onClick={() => setPickerOpen((o) => !o)}>
          <Plus size={14} /> {t('arcNew')}
        </button>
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
                const next = deleteArc(doc.id)
                setDocs(next)
                setActiveId(next[0]?.id ?? null)
              }}
              title={t('arcDeleteDoc')}
            >
              <Trash2 size={13} />
            </button>
          </>
        )}
      </div>

      {listOpen && (
        <div className="arcing-doclist">
          {docs.length === 0 && <div className="arcing-doclist-empty">{t('arcNoDocs')}</div>}
          {docs.map((d) => (
            <button
              key={d.id}
              className={`arcing-docitem ${d.id === activeId ? 'active' : ''}`}
              onClick={() => { setActiveId(d.id); setListOpen(false) }}
            >
              <span className="arcing-docitem-ref">{d.reference}</span>
              <span className="arcing-docitem-meta">{d.nodes.length} {t('arcPhrases')}</span>
            </button>
          ))}
        </div>
      )}

      {pickerOpen && (
        <div className="arcing-picker">
          <select value={pBook} onChange={(e) => { setPBook(e.target.value); setPChapter(1); setPFrom(1); setPTo(1) }}>
            <option value="">{t('arcPickBook')}</option>
            {books.map((b) => <option key={b.code} value={b.code}>{b.name}</option>)}
          </select>
          <select value={pChapter} onChange={(e) => { setPChapter(Number(e.target.value)); setPFrom(1); setPTo(1) }} disabled={!pBook}>
            {chapters.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <select value={pTranslation} onChange={(e) => setPTranslation(e.target.value)} disabled={!pBook}>
            <option value="">{t('arcAnyTranslation')}</option>
            {chapterTranslations.map((tr) => <option key={tr} value={tr}>{tr.toUpperCase()}</option>)}
          </select>
          <select value={pFrom} onChange={(e) => { setPFrom(Number(e.target.value)); setPTo(Math.max(Number(e.target.value), pTo)) }} disabled={!pBook}>
            {verseNums.map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
          <span className="arcing-picker-dash">–</span>
          <select value={pTo} onChange={(e) => setPTo(Number(e.target.value))} disabled={!pBook}>
            {verseNums.filter((n) => n >= pFrom).map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
          <button className="arcing-picker-go" onClick={createFromPicker} disabled={!pBook || !verseNums.length}>
            {t('arcCreate')}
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
    </div>
  )
}
