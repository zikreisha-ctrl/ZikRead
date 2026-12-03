const productionProject = 'https://nimlbyinqckeuhyaioir.supabase.co'
const productionOrigin = 'https://zikreisha-ctrl.github.io'

export function isAppOrigin(origin: string, configured: string | undefined, project: string | undefined) {
  if (!origin) return false
  if (project?.replace(/\/$/, '') === productionProject && origin === productionOrigin) return true
  return (configured ?? '').split(',').some(value => value.trim() === origin)
}
