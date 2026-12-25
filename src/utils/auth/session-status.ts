export type SessionStatus = "loading" | "guest" | "error" | "ready"

/**
 * `ready` with a user; `guest` when signed out. better-auth leaves the session null when its
 * request fails, as when signed out; only a 401 means signed out, so another failure is `error`.
 */
export function getSessionStatus(session: {
  hasUser: boolean
  isPending: boolean
  error: { status: number } | null
}): SessionStatus {
  if (session.isPending) return "loading"
  if (session.hasUser) return "ready"
  return session.error && session.error.status !== 401 ? "error" : "guest"
}
