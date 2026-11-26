import { onRequest } from 'firebase-functions/v2/https'
import { defineSecret } from 'firebase-functions/params'
import type { Request, Response } from 'express'
import { logger } from 'firebase-functions'
import { isAllowedOrigin, setCorsHeaders } from './cors'

// Server-side holders for the API.Bible and NLT.TO keys — both providers
// issue keys meant to stay private, so the web client calls this proxy
// instead of baking VITE_ keys into the shipped bundle.
const API_BIBLE_KEY = defineSecret('API_BIBLE_KEY')
const NLT_API_KEY = defineSecret('NLT_API_KEY')

const PROVIDERS: Record<string, { base: string; auth: (url: URL, headers: Record<string, string>) => void }> = {
  apibible: {
    base: 'https://rest.api.bible/v1',
    auth: (_url, headers) => {
      headers['api-key'] = API_BIBLE_KEY.value()
    },
  },
  nlt: {
    base: 'https://api.nlt.to/api',
    auth: (url) => {
      url.searchParams.set('key', NLT_API_KEY.value())
    },
  },
}

// Paths the app is allowed to reach — an open proxy to either API would
// hand strangers a free ride on the account's quota.
const ALLOWED_PATH = /^\/(bibles|bible-versions|bible-books|bible-chapters|passages|search|verses|chapters|books|sections|audio-bibles)(\/[A-Za-z0-9._\-/]*)?$/

export const proxyBibleApis = onRequest(
  { region: 'us-central1', secrets: [API_BIBLE_KEY, NLT_API_KEY], timeoutSeconds: 30 },
  async (req: Request, res: Response) => {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined
    const allowedOrigin = isAllowedOrigin(origin)
    setCorsHeaders(res, allowedOrigin)

    if (req.method === 'OPTIONS') {
      res.status(204).end()
      return
    }

    if (req.method !== 'GET') {
      res.status(405).send('GET only')
      return
    }

    // /api/bible/<provider>/<api path...>
    const PROXY_PREFIX = '/api/bible'
    let path = req.path || '/'
    if (path.startsWith(PROXY_PREFIX)) path = path.slice(PROXY_PREFIX.length) || '/'
    const segs = path.split('/').filter(Boolean)
    const provider = PROVIDERS[segs[0] ?? '']
    if (!provider) {
      res.status(400).send('Unknown provider')
      return
    }
    const apiPath = '/' + segs.slice(1).join('/')
    if (!ALLOWED_PATH.test(apiPath)) {
      res.status(400).send('Path not allowed')
      return
    }

    const target = new URL(provider.base + apiPath)
    for (const [key, value] of Object.entries(req.query)) {
      if (typeof value === 'string') target.searchParams.append(key, value)
    }
    const headers: Record<string, string> = { Accept: 'application/json, text/html' }
    try {
      provider.auth(target, headers)
    } catch (err) {
      logger.error('bible-proxy key not configured', err)
      res.status(500).send('Upstream key not configured')
      return
    }

    try {
      const upstream = await fetch(target.toString(), { headers })
      const body = await upstream.arrayBuffer()
      res.status(upstream.status)
      const ct = upstream.headers.get('content-type')
      if (ct) res.setHeader('Content-Type', ct)
      res.setHeader('Cache-Control', 'public, max-age=300')
      res.send(Buffer.from(body))
    } catch (err) {
      logger.error('bible-proxy upstream failure', err)
      res.status(502).send('Upstream request failed')
    }
  },
)
