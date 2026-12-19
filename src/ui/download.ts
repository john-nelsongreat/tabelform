/** Kept like the original import download: the anchor and URL must outlive the click. */
const ANCHOR_REMOVE_DELAY_MS = 1_000
const URL_REVOKE_DELAY_MS = 60_000

let activeUrl: string | null = null
let activeAnchor: HTMLAnchorElement | null = null
let removeAnchorTimer: number | null = null
let revokeUrlTimer: number | null = null

export function releaseDownload(): void {
  if (removeAnchorTimer !== null) {
    window.clearTimeout(removeAnchorTimer)
    removeAnchorTimer = null
  }
  if (revokeUrlTimer !== null) {
    window.clearTimeout(revokeUrlTimer)
    revokeUrlTimer = null
  }
  activeAnchor?.remove()
  activeAnchor = null
  if (activeUrl !== null) {
    URL.revokeObjectURL(activeUrl)
    activeUrl = null
  }
}

export function downloadBytes(bytes: Uint8Array, fileName: string, mimeType: string): void {
  // At most one object URL is alive at a time: the previous one is released first, and the
  // browser may not start the download until after this function returns.
  releaseDownload()
  // slice() hands the Blob a copy, so the retained bytes stay untouched and the
  // ArrayBuffer-backed view BlobPart requires.
  const url = URL.createObjectURL(new Blob([bytes.slice()], { type: mimeType }))
  activeUrl = url
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = fileName
  activeAnchor = anchor
  document.body.append(anchor)
  anchor.click()
  removeAnchorTimer = window.setTimeout(() => {
    anchor.remove()
    if (activeAnchor === anchor) activeAnchor = null
    removeAnchorTimer = null
  }, ANCHOR_REMOVE_DELAY_MS)
  revokeUrlTimer = window.setTimeout(() => {
    URL.revokeObjectURL(url)
    if (activeUrl === url) activeUrl = null
    revokeUrlTimer = null
  }, URL_REVOKE_DELAY_MS)
}

export function downloadBlob(blob: Blob, fileName: string, mimeType = blob.type): void {
  releaseDownload()
  const downloadBlob = mimeType === '' || blob.type === mimeType
    ? blob
    : new Blob([blob], { type: mimeType })
  const url = URL.createObjectURL(downloadBlob)
  activeUrl = url
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = fileName
  activeAnchor = anchor
  document.body.append(anchor)
  anchor.click()
  removeAnchorTimer = window.setTimeout(() => {
    anchor.remove()
    if (activeAnchor === anchor) activeAnchor = null
    removeAnchorTimer = null
  }, ANCHOR_REMOVE_DELAY_MS)
  revokeUrlTimer = window.setTimeout(() => {
    URL.revokeObjectURL(url)
    if (activeUrl === url) activeUrl = null
    revokeUrlTimer = null
  }, URL_REVOKE_DELAY_MS)
}
