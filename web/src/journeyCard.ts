import { findVerse } from './bible'
import type { GuidedJourney } from './guidedJourneys'

function rand(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 0xffffffff
  }
}

// Renders a shareable journey card to a canvas — dark star-field, journey
// name, the stop list with verse refs, and the Abide footer. Exported PNG is
// 1080x1350 (portrait, story-friendly).
export function renderJourneyCard(journey: GuidedJourney): HTMLCanvasElement {
  const W = 1080
  const H = 1350
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')!

  const bg = ctx.createLinearGradient(0, 0, 0, H)
  bg.addColorStop(0, '#10151f')
  bg.addColorStop(0.6, '#171e2c')
  bg.addColorStop(1, '#0c101a')
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, W, H)

  const r = rand(42)
  for (let i = 0; i < 260; i++) {
    const x = r() * W
    const y = r() * H
    const rad = r() * 1.8 + 0.3
    const a = 0.15 + r() * 0.55
    ctx.beginPath()
    ctx.arc(x, y, rad, 0, Math.PI * 2)
    ctx.fillStyle = `rgba(240, 214, 140, ${a.toFixed(2)})`
    ctx.fill()
  }

  // Faint connecting path through a handful of stars — the journey thread.
  ctx.strokeStyle = 'rgba(240, 214, 140, 0.22)'
  ctx.lineWidth = 2
  ctx.beginPath()
  const pathR = rand(7)
  let px = 90
  ctx.moveTo(px, 300)
  for (let i = 0; i < 6; i++) {
    px += (W - 180) / 6
    ctx.lineTo(px, 300 + (pathR() - 0.5) * 220)
  }
  ctx.stroke()

  const gold = 'rgb(240, 214, 140)'
  const dim = 'rgba(226, 210, 170, 0.75)'

  ctx.textAlign = 'center'
  ctx.fillStyle = dim
  ctx.font = '600 30px Georgia, serif'
  ctx.fillText('A GUIDED JOURNEY', W / 2, 150)

  ctx.fillStyle = gold
  ctx.font = '700 72px Georgia, serif'
  ctx.fillText(journey.name, W / 2, 240)

  ctx.fillStyle = dim
  ctx.font = 'italic 32px Georgia, serif'
  const desc = journey.description.length > 70 ? `${journey.description.slice(0, 70)}…` : journey.description
  ctx.fillText(desc, W / 2, 300)

  ctx.strokeStyle = 'rgba(240, 214, 140, 0.4)'
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(W / 2 - 120, 350)
  ctx.lineTo(W / 2 + 120, 350)
  ctx.stroke()

  // Stop list — numbered, label left, reference right.
  ctx.textAlign = 'left'
  const top = 440
  const rowH = Math.min(64, Math.floor((H - top - 160) / journey.stops.length))
  journey.stops.forEach((stop, i) => {
    const y = top + i * rowH
    const v = findVerse(stop.verseId)
    const ref = v ? `${v.bookName} ${v.chapter}:${v.verse}` : stop.verseId
    ctx.fillStyle = 'rgba(240, 214, 140, 0.5)'
    ctx.font = '600 26px Georgia, serif'
    ctx.fillText(String(i + 1).padStart(2, '0'), 110, y + 8)
    ctx.fillStyle = 'rgb(235, 224, 196)'
    ctx.font = '600 32px Georgia, serif'
    ctx.fillText(stop.label, 180, y + 8)
    ctx.textAlign = 'right'
    ctx.fillStyle = dim
    ctx.font = 'italic 28px Georgia, serif'
    ctx.fillText(ref, W - 110, y + 8)
    ctx.textAlign = 'left'
    // Small connector dot between rows — the path feel.
    if (i < journey.stops.length - 1) {
      ctx.strokeStyle = 'rgba(240, 214, 140, 0.18)'
      ctx.beginPath()
      ctx.moveTo(124, y + 18)
      ctx.lineTo(124, y + rowH + 6)
      ctx.stroke()
    }
  })

  ctx.textAlign = 'center'
  ctx.fillStyle = 'rgba(226, 210, 170, 0.6)'
  ctx.font = 'italic 30px Georgia, serif'
  ctx.fillText('Abide · rootedinchrist.faith', W / 2, H - 80)

  return canvas
}

// Shares the rendered card via the Web Share API (mobile sheets) or falls
// back to a plain PNG download.
export async function shareJourneyCard(journey: GuidedJourney): Promise<'shared' | 'downloaded'> {
  const canvas = renderJourneyCard(journey)
  const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png'))
  if (!blob) throw new Error('Could not render journey card')
  const file = new File([blob], `${journey.id}-journey.png`, { type: 'image/png' })
  const nav = navigator as Navigator & { canShare?: (data: ShareData) => boolean }
  if (typeof navigator.share === 'function' && (!nav.canShare || nav.canShare({ files: [file] }))) {
    try {
      await navigator.share({ files: [file], title: journey.name })
      return 'shared'
    } catch (err) {
      if ((err as Error).name === 'AbortError') return 'shared'
      // Fall through to download on other share failures.
    }
  }
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = file.name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
  return 'downloaded'
}
