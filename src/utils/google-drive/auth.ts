import { z } from "zod"
import { browser, storage } from "#imports"
import { env } from "@/env"
import { createLogger } from "@/utils/logging/logger"
import { GOOGLE_DRIVE_TOKEN_STORAGE_KEY } from "../constants/config"
import { isPhoneOrTabletBrowser } from "../side-panel"

const log = createLogger("google-drive/auth")

const GOOGLE_CLIENT_ID = env.WXT_GOOGLE_CLIENT_ID ?? "YOUR_CLIENT_ID"
const GOOGLE_SCOPES = [
  "https://www.googleapis.com/auth/drive.appdata",
  "https://www.googleapis.com/auth/userinfo.email",
]
const TOKEN_EXPIRY_BUFFER_MS = 60000

const googleAuthTokenSchema = z.object({
  access_token: z.string(),
  expires_at: z.number(),
  token_type: z.string().default("Bearer"),
})

const googleUserInfoSchema = z.object({
  id: z.string(),
  email: z.email(),
  verified_email: z.boolean(),
  picture: z.url().optional(),
})

/**
 * The signed-in account is no longer the one an operation was started for.
 *
 * Thrown rather than silently retargeted: a dialog can stay open long enough
 * for another tab to switch accounts, and finishing the write against whoever
 * is current puts the user's data in a Drive they did not choose while the
 * metadata still records the one they did.
 */
export class GoogleAccountChangedError extends Error {
  constructor(
    readonly expected: string,
    readonly actual: string,
  ) {
    super(`Google account changed from ${expected} to ${actual}`)
    this.name = "GoogleAccountChangedError"
  }
}

export type GoogleAuthToken = z.infer<typeof googleAuthTokenSchema>
export type GoogleUserInfo = z.infer<typeof googleUserInfoSchema>

/**
 * Whether this browser can sign in to Google, which Drive sync can't do without.
 * Safari has no `identity` API at all.
 */
export function isGoogleDriveSyncSupported(): boolean {
  return typeof browser.identity?.launchWebAuthFlow === "function"
}

/**
 * Whether the settings have Drive sync at all. Phones and tablets go without: Firefox on Android has
 * no `identity` API, and Edge on Android has `launchWebAuthFlow`, which fails with "Couldn't create a
 * browser window to display an authorization page."
 */
export function hasGoogleDriveSyncSetting(): boolean {
  return !isPhoneOrTabletBrowser()
}

/**
 * Get token from storage with validation
 */
async function getTokenFromStorage(): Promise<GoogleAuthToken | null> {
  try {
    const tokenData = await storage.getItem<GoogleAuthToken>(
      `local:${GOOGLE_DRIVE_TOKEN_STORAGE_KEY}`,
    )
    if (!tokenData) {
      return null
    }

    const parsed = googleAuthTokenSchema.safeParse(tokenData)
    if (!parsed.success) {
      log.warn("Invalid token data in storage", { error: parsed.error })
      return null
    }

    return parsed.data
  } catch (error) {
    log.error("Failed to get token from storage", { error })
    return null
  }
}

/**
 * Authenticate with Google Drive using OAuth 2.0
 */
export async function authenticateGoogleDriveAndSaveTokenToStorage(): Promise<string> {
  try {
    const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth")
    authUrl.searchParams.set("client_id", GOOGLE_CLIENT_ID)
    authUrl.searchParams.set("response_type", "token")
    // Read only here: the settings page's opening screen imports this module,
    // and reading it at load time in a browser without `identity` breaks that
    // whole page.
    authUrl.searchParams.set("redirect_uri", browser.identity.getRedirectURL())
    authUrl.searchParams.set("scope", GOOGLE_SCOPES.join(" "))
    authUrl.searchParams.set("prompt", "select_account")

    const responseUrl = await browser.identity.launchWebAuthFlow({
      url: authUrl.toString(),
      interactive: true,
    })

    if (!responseUrl) {
      throw new Error("No response URL from Google OAuth")
    }

    const url = new URL(responseUrl)
    const params = new URLSearchParams(url.hash.slice(1))
    const accessToken = params.get("access_token")
    const expiresIn = params.get("expires_in")

    if (!accessToken) {
      throw new Error("No access token in OAuth response")
    }

    const expiresAt = Date.now() + (expiresIn ? Number.parseInt(expiresIn, 10) * 1000 : 3600 * 1000)

    const tokenData: GoogleAuthToken = {
      access_token: accessToken,
      expires_at: expiresAt,
      token_type: "Bearer",
    }

    // Validate before storing
    const validatedToken = googleAuthTokenSchema.parse(tokenData)
    await storage.setItem(`local:${GOOGLE_DRIVE_TOKEN_STORAGE_KEY}`, validatedToken)

    return accessToken
  } catch (error) {
    log.error("Google OAuth authentication failed", { error })
    throw error
  }
}

/**
 * Get valid access token, re-authenticate if expired
 */
export async function getValidAccessToken(): Promise<string> {
  try {
    const tokenData = await getTokenFromStorage()

    // Re-authenticate if token not found or expiring soon (within 1 minute)
    if (!tokenData || Date.now() >= tokenData.expires_at - TOKEN_EXPIRY_BUFFER_MS) {
      return await authenticateGoogleDriveAndSaveTokenToStorage()
    }

    // Trust local expiry check - validate only on API 401 errors
    return tokenData.access_token
  } catch (error) {
    log.error("Failed to get valid access token", { error })
    throw error
  }
}

export async function clearAccessToken(): Promise<void> {
  try {
    await storage.removeItem(`local:${GOOGLE_DRIVE_TOKEN_STORAGE_KEY}`)
  } catch (error) {
    log.error("Failed to clear access token", { error })
    throw error
  }
}

/**
 * Check if user is authenticated with valid token
 */
export async function getIsAuthenticated(): Promise<boolean> {
  try {
    const tokenData = await getTokenFromStorage()

    if (!tokenData) {
      return false
    }

    return Date.now() < tokenData.expires_at - TOKEN_EXPIRY_BUFFER_MS
  } catch (error) {
    log.error("Failed to check authentication status", { error })
    return false
  }
}

/**
 * Fetch Google user info using access token
 */
export async function getGoogleUserInfo(accessToken: string): Promise<GoogleUserInfo> {
  const res = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
    headers: { Authorization: `Bearer ${accessToken}` },
  })

  if (!res.ok) {
    throw new Error(`Failed to fetch user info: ${res.status}`)
  }

  const data = await res.json()
  const parsed = googleUserInfoSchema.safeParse(data)

  if (!parsed.success) {
    log.error("Invalid user info response", { error: parsed.error })
    throw new Error("Invalid user info response")
  }

  return parsed.data
}
