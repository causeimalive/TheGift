import { getDownloadURL, ref, uploadBytes } from 'firebase/storage'
import { storage } from './firebase'

// Memory photo pipeline — client-side compress to WebP (full ≤1600px for the
// detail card, thumb ≤400px for lists) then upload under the owner's path.
// Both variants stay well under the 1MB budget in the masterplan.

const FULL_EDGE = 1600
const THUMB_EDGE = 400
const WEBP_QUALITY = 0.82

async function resizeToWebp(file: Blob, maxEdge: number): Promise<Blob> {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(bitmap.width * scale))
  canvas.height = Math.max(1, Math.round(bitmap.height * scale))
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('No 2d canvas context')
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/webp', WEBP_QUALITY),
  )
  if (!blob) throw new Error('WebP encode failed')
  return blob
}

export function memoryPhotoPaths(uid: string, memoryId: string): string[] {
  return [`memories/${uid}/${memoryId}/full.webp`, `memories/${uid}/${memoryId}/thumb.webp`]
}

export async function uploadMemoryPhoto(
  uid: string,
  memoryId: string,
  file: File,
): Promise<{ photoUrl: string; photoThumbUrl: string }> {
  const [fullPath, thumbPath] = memoryPhotoPaths(uid, memoryId)
  const [full, thumb] = await Promise.all([
    resizeToWebp(file, FULL_EDGE),
    resizeToWebp(file, THUMB_EDGE),
  ])
  const [photoUrl, photoThumbUrl] = await Promise.all([
    uploadBytes(ref(storage, fullPath), full, { contentType: 'image/webp' }).then((r) =>
      getDownloadURL(r.ref),
    ),
    uploadBytes(ref(storage, thumbPath), thumb, { contentType: 'image/webp' }).then((r) =>
      getDownloadURL(r.ref),
    ),
  ])
  return { photoUrl, photoThumbUrl }
}
