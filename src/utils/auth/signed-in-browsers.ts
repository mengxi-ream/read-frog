import { z } from "zod"
import { authClient, uncachedAuthFetch } from "./auth-client"

/**
 * The browsers the account is signed in on, from the API's own endpoints rather
 * than better-auth's `/list-sessions`, which answers only within a day of
 * signing in. They carry no tokens or addresses.
 *
 * Every request here skips the background's auth cache: another browser signs
 * in or out without touching this one's cookie, so a cached list would stay
 * wrong for up to a day, and would still show a browser just signed out.
 */
const signedInBrowserSchema = z.object({
  id: z.string(),
  userAgent: z.string().nullable(),
  // better-auth's client turns ISO strings into dates as it parses the JSON.
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
})

export type SignedInBrowser = z.infer<typeof signedInBrowserSchema>

const signedInBrowsersSchema = z.array(signedInBrowserSchema)

interface AuthFetchError {
  status: number
  statusText: string
  message?: string
}

function toError(error: AuthFetchError): Error {
  return new Error(error.message || error.statusText || `HTTP ${error.status}`)
}

export async function listSignedInBrowsers(): Promise<SignedInBrowser[]> {
  const { data, error } = await authClient.$fetch("/signed-in-browsers/list", {
    method: "GET",
    customFetchImpl: uncachedAuthFetch,
  })
  if (error) throw toError(error)
  return signedInBrowsersSchema.parse(data)
}

/** Signs out another browser. The API refuses the current one's own id. */
export async function signOutSignedInBrowser(id: string): Promise<void> {
  const { error } = await authClient.$fetch("/signed-in-browsers/sign-out", {
    method: "POST",
    body: { id },
    customFetchImpl: uncachedAuthFetch,
  })
  if (error) throw toError(error)
}

/** Signs out every browser but this one. */
export async function signOutOtherBrowsers(): Promise<void> {
  const { error } = await authClient.revokeOtherSessions()
  if (error) throw toError(error)
}
