const MUTED_COURSE_PALETTE = [
  '#3D6B59', // sage
  '#4A6880', // slate blue
  '#8C6D46', // warm ochre
  '#7D5252', // muted terracotta
  '#5A6E58', // moss
  '#6E6353', // umber
  '#4F6D6A', // spruce
  '#805B45', // sienna
] as const

export function courseColor(courseId?: string | null): string {
  if (!courseId) return MUTED_COURSE_PALETTE[0]
  let hash = 0
  for (let i = 0; i < courseId.length; i++) {
    hash = ((hash << 5) - hash + courseId.charCodeAt(i)) | 0
  }
  return MUTED_COURSE_PALETTE[Math.abs(hash) % MUTED_COURSE_PALETTE.length]
}
