import { auth } from './firebase'

export type AiStudyAction = 'explain' | 'context' | 'crossrefs' | 'words' | 'application' | 'custom'

export type AiStudyVerseInput = {
  id: string
  reference: string
  text: string
}

export type AiStudyRequest = {
  action: AiStudyAction
  question?: string
  verse: AiStudyVerseInput & { translation: string }
  surroundingVerses: AiStudyVerseInput[]
  crossReferences: Array<AiStudyVerseInput & { kind?: string; sharedTerms?: string[] }>
  originalWords: Array<{
    code: string
    lemma: string
    transliteration: string
    definition: string
    renderings: string[]
    morphology?: string
  }>
  people: Array<{ name: string; era?: string; dateRange?: string }>
  places: Array<{ name: string; region?: string; modernName?: string; description?: string }>
  commentary?: { title: string; body: string } | null
  viewpoint?: {
    title: string
    reference: string
    views: Array<{ tradition: string; summary: string; verses: string[] }>
  } | null
}

export type AiStudyResponse = {
  summary: string
  insights: Array<{ text: string; citations: string[] }>
  context: string
  applications: string[]
  cautions: string[]
  followups: string[]
  generatedAt: string
  model: string
  cached: boolean
}

async function postAiStudy(url: string, payload: AiStudyRequest, token: string): Promise<AiStudyResponse> {
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify(payload),
  })
  const contentType = response.headers.get('content-type') ?? ''
  if (!contentType.includes('application/json')) {
    throw new Error('not-json')
  }
  const data = await response.json()
  if (!response.ok) {
    throw new Error(typeof data?.error === 'string' ? data.error : `AI study failed (${response.status})`)
  }
  return data as AiStudyResponse
}

export async function requestAiStudy(payload: AiStudyRequest): Promise<AiStudyResponse> {
  const user = auth.currentUser
  if (!user) {
    throw new Error('Sign in is still finishing. Try again in a moment.')
  }
  const token = await user.getIdToken()
  try {
    return await postAiStudy('/api/ai/study', payload, token)
  } catch (error: any) {
    // Vite's SPA fallback returns HTML for unknown /api routes during local
    // development. Production hosting rewrites the same path to the function,
    // so use it as the development fallback without exposing any credential.
    if (error?.message !== 'not-json' || window.location.hostname.endsWith('rootedinchrist.faith')) throw error
    return postAiStudy('https://rootedinchrist.faith/api/ai/study', payload, token)
  }
}
