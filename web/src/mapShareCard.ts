export type MapCardStop = { label: string; detail?: string }

// Place/route share cards, matching the journey-card visual language.
export function renderMapCard(title: string, subtitle: string, stops: MapCardStop[]): HTMLCanvasElement {
  const W = 1080
  const H = 1350
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')!

  const bg = ctx.createLinearGradient(0, 0, W, H)
  bg.addColorStop(0, '#10151f')
  bg.addColorStop(0.6, '#171e2c')
  bg.addColorStop(1, '#0c101a')
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, W, H)

  // Antique-map contour lines.
  ctx.strokeStyle = 'rgba(240, 214, 140, 0.09)'
  ctx.lineWidth = 2
  for (let i = 0; i < 9; i++) {
    ctx.beginPath()
    ctx.ellipse(W * 0.5, H * 0.42, 150 + i * 75, 90 + i * 50, -0.35, 0, Math.PI * 2)
    ctx.stroke()
  }

  const gold = 'rgb(240, 214, 140)'
  const dim = 'rgba(226, 210, 170, 0.75)'
  ctx.textAlign = 'center'
  ctx.fillStyle = dim
  ctx.font = '600 30px Georgia, serif'
  ctx.fillText('THE ABIDE SCRIPTURE MAP', W / 2, 150)
  ctx.fillStyle = gold
  ctx.font = '700 76px Georgia, serif'
  ctx.fillText(title, W / 2, 250)
  ctx.fillStyle = dim
  ctx.font = 'italic 32px Georgia, serif'
  ctx.fillText(subtitle, W / 2, 315)

  ctx.strokeStyle = 'rgba(240, 214, 140, 0.4)'
  ctx.beginPath()
  ctx.moveTo(W / 2 - 120, 360)
  ctx.lineTo(W / 2 + 120, 360)
  ctx.stroke()

  ctx.textAlign = 'left'
  const list = stops.slice(0, 9)
  const rowH = 76
  list.forEach((stop, i) => {
    const y = 440 + i * rowH
    ctx.fillStyle = gold
    ctx.font = '700 30px Georgia, serif'
    ctx.fillText(`${i + 1}.`, 110, y + 8)
    ctx.fillStyle = 'rgba(245, 238, 215, 0.95)'
    ctx.font = '34px Georgia, serif'
    const label = stop.label.length > 38 ? `${stop.label.slice(0, 38)}…` : stop.label
    ctx.fillText(label, 160, y + 8)
    if (stop.detail) {
      ctx.fillStyle = dim
      ctx.font = 'italic 27px Georgia, serif'
      ctx.fillText(stop.detail.length > 45 ? `${stop.detail.slice(0, 45)}…` : stop.detail, 160, y + 43)
    }
    if (i < list.length - 1) {
      ctx.strokeStyle = 'rgba(240, 214, 140, 0.18)'
      ctx.beginPath()
      ctx.moveTo(124, y + 22)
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

export async function shareMapCard(title: string, subtitle: string, stops: MapCardStop[]): Promise<'shared' | 'downloaded'> {
  const canvas = renderMapCard(title, subtitle, stops)
  const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png'))
  if (!blob) throw new Error('Could not render map card')
  const file = new File([blob], `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-map.png`, { type: 'image/png' })
  const nav = navigator as Navigator & { canShare?: (data: ShareData) => boolean }
  if (typeof navigator.share === 'function' && (!nav.canShare || nav.canShare({ files: [file] }))) {
    try {
      await navigator.share({ files: [file], title })
      return 'shared'
    } catch (err) {
      if ((err as Error).name === 'AbortError') return 'shared'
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
