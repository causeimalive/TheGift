import { onRequest } from 'firebase-functions/v2/https'
import type { Request, Response } from 'express'
import getRawBody from 'raw-body'
import { logger } from 'firebase-functions'
import { isAllowedOrigin, setCorsHeaders } from './cors'

export { mintYouVersionFirebaseToken } from './youversionAuth'
export { analyzeBibleGraph } from './graphAnalysis'
export { proxyBibleApis } from './bibleApis'
export { aiStudy } from './aiStudy'

export const proxyYouVersion = onRequest(
  { region: 'us-central1' },
  async (req: Request, res: Response) => {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined
    const allowedOrigin = isAllowedOrigin(origin)
    setCorsHeaders(res, allowedOrigin)

    if (req.method === 'OPTIONS') {
      res.status(204).end()
      return
    }

    const PROXY_PREFIX = '/api/youversion'
    let path = req.path || '/'
    if (path.startsWith(PROXY_PREFIX)) {
      path = path.slice(PROXY_PREFIX.length) || '/'
    }

    if (path === '/' || !path) {
      res.status(400).send('Missing YouVersion API path')
      return
    }

    const rawHost = req.query.host
    const host = (Array.isArray(rawHost) ? rawHost[0] : rawHost) ?? 'api.youversion.com'
    const query = new URLSearchParams()
    const arrayKey = (key: string) => (key.endsWith('[]') ? key : `${key}[]`)
    for (const [key, value] of Object.entries(req.query)) {
      if (key === 'path' || key === 'host') continue
      if (typeof value === 'string') {
        query.append(key, value)
      } else if (Array.isArray(value)) {
        const useKey = arrayKey(key)
        for (const item of value) {
          query.append(useKey, String(item))
        }
      }
    }
    const queryString = query.toString()
    const yvUrl = `https://${host}${path}${queryString ? `?${queryString}` : ''}`

    const forwardHeaders = new Set([
      'authorization',
      'x-yvp-app-key',
      'x-yvp-installation-id',
      'x-yvp-sdk',
      'x-youversion-app-platform',
      'x-youversion-app-version',
      'x-youversion-client',
      'user-agent',
      'accept-language',
      'accept',
      'content-type',
      'content-length',
      'range',
    ])
    const headers: Record<string, string> = {}
    for (const [key, value] of Object.entries(req.headers)) {
      if (forwardHeaders.has(key.toLowerCase()) && typeof value === 'string') {
        headers[key.toLowerCase()] = value
      }
    }
    if (!headers['x-yvp-sdk']) {
      headers['x-yvp-sdk'] = 'ReactSDK=2.5.0'
    }
    // Some YouVersion API hosts (e.g. search.youversionapi.com) reject
    // requests missing these headers outright. The client SDK doesn't set
    // them, so default them here rather than failing every search request.
    if (!headers['x-youversion-app-platform']) {
      headers['x-youversion-app-platform'] = 'web'
    }
    if (!headers['x-youversion-app-version']) {
      headers['x-youversion-app-version'] = '1.0.0'
    }
    if (!headers['x-youversion-client']) {
      headers['x-youversion-client'] = 'RootedInChrist'
    }
    if (!headers['user-agent']) {
      headers['user-agent'] = 'RootedInChrist/1.0 (+https://rootedinchrist.faith)'
    }

    let body: Buffer | undefined
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      if (Buffer.isBuffer((req as any).rawBody)) {
        body = (req as any).rawBody
      } else if (Buffer.isBuffer(req.body)) {
        body = req.body
      } else if (typeof req.body === 'string' && req.body.length > 0) {
        body = Buffer.from(req.body)
      } else if (typeof (req as any).rawBody === 'string' && (req as any).rawBody.length > 0) {
        body = Buffer.from((req as any).rawBody)
      } else {
        try {
          body = await getRawBody(req, {
            length: Number(req.headers['content-length']) || undefined,
            limit: '5mb',
          })
        } catch (e) {
          logger.warn('Could not read request body: ' + String(e) + ' ' + JSON.stringify(e))
        }
      }
      if (body) {
        headers['content-length'] = String(body.length)
      } else {
        logger.warn('Request body missing for ' + req.method + ' ' + req.path)
      }
    }

    try {
      logger.info(`Proxying ${req.method} ${yvUrl}`)
      const yvRes = await fetch(yvUrl, {
        method: req.method,
        headers,
        body,
        redirect: 'manual',
      })
      const responseBuffer = Buffer.from(await yvRes.arrayBuffer())

      res.status(yvRes.status)
      yvRes.headers.forEach((value, key) => {
        const lower = key.toLowerCase()
        if (['content-length', 'transfer-encoding', 'connection', 'content-encoding', 'keep-alive', 'accept-ranges'].includes(lower)) return
        res.setHeader(key, value)
      })
      if (!yvRes.headers.has('content-type') && responseBuffer.length > 0) {
        res.setHeader('Content-Type', 'text/plain; charset=utf-8')
      }
      res.send(responseBuffer)
    } catch (error: any) {
      logger.error('YouVersion proxy request failed', error)
      res.status(502).send(`Proxy request failed: ${error.message || String(error)}`)
    }
  },
)
