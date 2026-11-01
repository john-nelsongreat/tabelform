let lastRevision = 0

/**
 * Every workspace and staged import draws its revision here, so a revision is never reused
 * across screens or engine slots.
 */
export function nextRevision(): number {
  lastRevision += 1
  return lastRevision
}
