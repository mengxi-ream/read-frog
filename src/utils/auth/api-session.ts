import type { Browser } from "#imports"
import { browser } from "#imports"
import { env } from "@/env"
import { createLogger } from "@/utils/logging/logger"
import { digest, readSessionCookies } from "./safari-session"

const log = createLogger("auth/api-session")

/**
 * The session cookies a request to the API would carry. Without host access to
 * the API they can't be read, and the request wouldn't carry them either.
 *
 * Any session cookie counts, whatever its prefix: the API names it
 * `<prefix>.session_token`, and staging and preview APIs set their own prefix
 * in place of the default `better-auth`. A cookie of something else that
 * happens to match only means the server is asked.
 *
 * `null` when there is no telling: the cookies can't be read (Firefox with
 * first-party isolation wants a `firstPartyDomain`). Safari sends the session
 * cookies it can read itself, so they are the answer there; it reads none
 * without access to the site, since reading them would ask the user for it.
 */
export async function readApiSessionCookies(): Promise<Browser.cookies.Cookie[] | null> {
  if (import.meta.env.BROWSER === "safari") return await readSessionCookies()
  try {
    const cookies = await browser.cookies.getAll({ url: env.WXT_API_URL })
    return cookies.filter((cookie) => cookie.name.endsWith(".session_token"))
  } catch (error) {
    log.warn("Could not read the session cookie", { error })
    return null
  }
}

/**
 * Whether a request to the API could go out signed in. Without a session
 * cookie for it, the server could only answer that the reader is signed out,
 * so that is the answer, with no request: most readers who ask are signed out.
 * `true` when the cookies can't be read.
 */
export async function mayBeSignedIn(): Promise<boolean> {
  const cookies = await readApiSessionCookies()
  return cookies === null || cookies.length > 0
}

/** A digest of the session cookies, never their values. */
export async function digestSessionCookies(cookies: Browser.cookies.Cookie[]): Promise<string> {
  return await digest(
    cookies
      .map((cookie) => cookie.value)
      .sort()
      .join("\n"),
  )
}

/** The session the API sees, as a digest of its cookies; `null` when they can't be read. */
export async function readApiSession(): Promise<string | null> {
  const cookies = await readApiSessionCookies()
  if (cookies === null) return null
  return await digestSessionCookies(cookies)
}
