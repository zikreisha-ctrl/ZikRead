type Operation = 'teacher' | 'tts' | 'url-import'

export async function authenticate(request: Request): Promise<{ status: number; id?: string }> {
  const authorization = request.headers.get('Authorization')
  if (!authorization?.startsWith('Bearer ')) return { status: 401 }
  const url = Deno.env.get('SUPABASE_URL')
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !serviceKey) return { status: 503 }
  try {
    const response = await fetch(url + '/auth/v1/user', {
      headers: { Authorization: authorization, apikey: serviceKey },
      signal: AbortSignal.timeout(5000),
    })
    if (!response.ok) return { status: response.status >= 500 ? 503 : 401 }
    const { id } = await response.json()
    return typeof id === 'string' ? { status: 200, id } : { status: 401 }
  } catch {
    return { status: 503 }
  }
}

export async function takeQuota(id: string, operation: Operation) {
  const url = Deno.env.get('SUPABASE_URL')
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !serviceKey) return 503
  try {
    const quota = await fetch(url + '/rest/v1/rpc/zikread_take_quota', {
      method: 'POST', headers: {
        Authorization: 'Bearer ' + serviceKey, apikey: serviceKey, 'Content-Type': 'application/json',
      },
      body: JSON.stringify({ subject: id, operation }),
      signal: AbortSignal.timeout(5000),
    })
    if (!quota.ok) return 503
    return await quota.json() === true ? 200 : 429
  } catch {
    return 503
  }
}

export async function authorize(request: Request, operation: Operation) {
  const subject = await authenticate(request)
  return subject.id ? takeQuota(subject.id, operation) : subject.status
}

export function quotaMessage(status: number) {
  return status === 401 ? 'Sign in to use this feature.' :
    status === 429 ? 'Request limit reached. Try again in a minute.' : 'This service is temporarily unavailable.'
}
