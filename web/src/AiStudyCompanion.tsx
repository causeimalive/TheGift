import { FormEvent, useEffect, useMemo, useRef, useState } from 'react'
import { Loader2, Send, Sparkles } from 'lucide-react'
import { getAllVerses, parseVerseReference, type VerseMatch } from './bible'
import type { VerseLemma } from './lemmas'
import type { CommentaryEntry } from './commentary'
import type { ViewpointPassage } from './viewpoints'
import { requestAiStudy, type AiStudyAction, type AiStudyResponse } from './aiStudy'
import type { Character, Place, Verse } from './types'

const ACTIONS: Array<{ id: Exclude<AiStudyAction, 'custom'>; label: string }> = [
  { id: 'explain', label: 'Explain' },
  { id: 'context', label: 'Context' },
  { id: 'crossrefs', label: 'Cross-refs' },
  { id: 'words', label: 'Words' },
  { id: 'application', label: 'Apply' },
]

function referenceFor(verse: Verse): string {
  return `${verse.bookName} ${verse.chapter}:${verse.verse}`
}

function Citation({ reference, onOpenVerse }: { reference: string; onOpenVerse: (verseId: string) => void }) {
  const verseId = useMemo(() => parseVerseReference(reference)?.[0]?.id, [reference])
  if (!verseId) return <span className="ai-citation">{reference}</span>
  return (
    <button type="button" className="ai-citation ai-citation-link" onClick={() => onOpenVerse(verseId)}>
      {reference}
    </button>
  )
}

export function AiStudyCompanion({
  verse,
  versionAbbr,
  relatedMatches,
  verseLemmas,
  commentary,
  viewpoint,
  characters,
  places,
  onOpenVerse,
}: {
  verse: Verse
  versionAbbr: string
  relatedMatches: VerseMatch[]
  verseLemmas: VerseLemma[]
  commentary: CommentaryEntry | null
  viewpoint: ViewpointPassage | null
  characters: Character[]
  places: Place[]
  onOpenVerse: (verseId: string) => void
}) {
  const [question, setQuestion] = useState('')
  const [response, setResponse] = useState<AiStudyResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loadingAction, setLoadingAction] = useState<AiStudyAction | null>(null)
  const requestSeq = useRef(0)

  useEffect(() => {
    requestSeq.current += 1
    setResponse(null)
    setError(null)
    setLoadingAction(null)
    setQuestion('')
  }, [verse.id])

  const surroundingVerses = useMemo(() => {
    return getAllVerses()
      .filter((candidate) => candidate.book === verse.book && candidate.chapter === verse.chapter && Math.abs(candidate.verse - verse.verse) <= 2)
      .sort((a, b) => a.verse - b.verse)
      .slice(0, 7)
      .map((candidate) => ({ id: candidate.id, reference: referenceFor(candidate), text: candidate.text }))
  }, [verse])

  const run = async (action: AiStudyAction, customQuestion = '') => {
    const seq = ++requestSeq.current
    setLoadingAction(action)
    setError(null)
    try {
      const result = await requestAiStudy({
        action,
        question: customQuestion,
        verse: {
          id: verse.id,
          reference: referenceFor(verse),
          text: verse.text,
          translation: versionAbbr || verse.translation.toUpperCase(),
        },
        surroundingVerses,
        crossReferences: relatedMatches.slice(0, 8).map((match) => ({
          id: match.verse.id,
          reference: referenceFor(match.verse),
          text: match.verse.text,
          kind: match.kind,
          sharedTerms: match.sharedTerms.slice(0, 6),
        })),
        originalWords: verseLemmas.slice(0, 8).map(({ code, entry, morph }) => ({
          code,
          lemma: entry.l,
          transliteration: entry.t,
          definition: entry.d,
          renderings: entry.r.slice(0, 8),
          morphology: morph ? `${morph.code}: ${morph.gloss}` : undefined,
        })),
        people: characters.slice(0, 6).map((character) => ({
          name: character.name,
          era: character.era,
          dateRange: character.approxDateRange,
        })),
        places: places.slice(0, 6).map((place) => ({
          name: place.name,
          region: place.region,
          modernName: place.modernName,
          description: place.description,
        })),
        commentary: commentary ? { title: commentary.title, body: commentary.body } : null,
        viewpoint: viewpoint ? {
          title: viewpoint.title,
          reference: viewpoint.ref,
          views: viewpoint.views.map((view) => ({
            tradition: view.tradition,
            summary: view.summary,
            verses: view.verses,
          })),
        } : null,
      })
      if (requestSeq.current === seq) setResponse(result)
    } catch (err: any) {
      if (requestSeq.current === seq) setError(err?.message || 'AI study is unavailable right now.')
    } finally {
      if (requestSeq.current === seq) setLoadingAction(null)
    }
  }

  const submitQuestion = (event: FormEvent) => {
    event.preventDefault()
    const trimmed = question.trim()
    if (!trimmed || loadingAction) return
    void run('custom', trimmed)
  }

  return (
    <section className="detail-card ai-study-card">
      <h4 className="section-title detail-section-title"><Sparkles size={14} /> AI Study Companion</h4>
      <p className="ai-study-intro">Grounded in this passage, nearby verses, cross-references, original words, places, people, and curated study data. Private notes are not sent.</p>

      <div className="ai-action-row" aria-label="AI study actions">
        {ACTIONS.map((action) => (
          <button
            key={action.id}
            type="button"
            className="ai-action-btn"
            disabled={loadingAction !== null}
            onClick={() => void run(action.id)}
          >
            {loadingAction === action.id ? <Loader2 size={13} className="spin" /> : null}
            {action.label}
          </button>
        ))}
      </div>

      <form className="ai-question-form" onSubmit={submitQuestion}>
        <input
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          placeholder={`Ask about ${referenceFor(verse)}…`}
          maxLength={700}
          disabled={loadingAction !== null}
        />
        <button type="submit" disabled={!question.trim() || loadingAction !== null} aria-label="Ask AI study question">
          {loadingAction === 'custom' ? <Loader2 size={15} className="spin" /> : <Send size={15} />}
        </button>
      </form>

      {error && <div className="ai-error" role="alert">{error}</div>}

      {loadingAction && !response && (
        <div className="ai-loading"><Loader2 size={15} className="spin" /> Studying the passage…</div>
      )}

      {response && (
        <div className="ai-response">
          {response.summary && <p className="ai-summary">{response.summary}</p>}

          {response.insights.length > 0 && (
            <div className="ai-response-block">
              <strong>Insights</strong>
              {response.insights.map((insight, index) => (
                <div key={index} className="ai-insight">
                  <p>{insight.text}</p>
                  {insight.citations.length > 0 && (
                    <div className="ai-citation-row">
                      {insight.citations.map((citation) => <Citation key={citation} reference={citation} onOpenVerse={onOpenVerse} />)}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {response.context && (
            <div className="ai-response-block">
              <strong>Context</strong>
              <p>{response.context}</p>
            </div>
          )}

          {response.applications.length > 0 && (
            <div className="ai-response-block">
              <strong>Applications</strong>
              <ul>
                {response.applications.map((item, index) => <li key={index}>{item}</li>)}
              </ul>
            </div>
          )}

          {response.cautions.length > 0 && (
            <div className="ai-response-block ai-cautions">
              <strong>Cautions</strong>
              <ul>
                {response.cautions.map((item, index) => <li key={index}>{item}</li>)}
              </ul>
            </div>
          )}

          {response.followups.length > 0 && (
            <div className="ai-response-block">
              <strong>Ask next</strong>
              <div className="ai-followup-row">
                {response.followups.map((item) => (
                  <button
                    key={item}
                    type="button"
                    className="ai-followup"
                    disabled={loadingAction !== null}
                    onClick={() => {
                      setQuestion(item)
                      void run('custom', item)
                    }}
                  >
                    {item}
                  </button>
                ))}
              </div>
            </div>
          )}

          <small className="ai-disclaimer">AI assistance can be wrong. Verify interpretations against Scripture and the cited passages{response.cached ? ' · cached response' : ''}.</small>
        </div>
      )}
    </section>
  )
}
