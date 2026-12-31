import type { APIProviderTypes } from "@read-frog/providers"
import type { FeatureId } from "./features"
import type { ConnectedAppId, SaveDestination } from "@/types/config/connected-apps"
import { browser } from "#imports"
import { isInPageFrame } from "./in-page-frame"
import { sendMessage } from "./message"
import { isPhoneOrTabletBrowser } from "./side-panel"

export interface OpenOptionsPageOptions {
  route?: `/${string}`
}

/** Names the options section a link wants scrolled into view. */
export const SECTION_QUERY_PARAM = "section"

/** The `id` on the Provider Config item, so `?section=` can scroll to it. */
export const PROVIDER_CONFIG_SECTION_ID = "provider-config"

/** Names the provider Provider Config should open once it is scrolled into view. */
export const PROVIDER_QUERY_PARAM = "provider"

/**
 * Names the provider *type* Provider Config should open, for links written by someone who cannot
 * know the id — an external site pointing at "your OpenAI provider". The first provider of that
 * type wins, and one is created when there is none.
 */
export const PROVIDER_TYPE_QUERY_PARAM = "providerType"

/** Names the field Provider Config should draw attention to once the provider is open. */
export const HIGHLIGHT_QUERY_PARAM = "highlight"

export const API_KEY_HIGHLIGHT_VALUE = "apiKey"

export interface ProviderConfigRouteOptions {
  /** Flash a ring around the API key input — for links whose whole point is that field. */
  highlightApiKey?: boolean
}

function buildProviderConfigRouteFrom(
  params: URLSearchParams,
  options?: ProviderConfigRouteOptions,
): `/${string}` {
  if (options?.highlightApiKey) {
    params.set(HIGHLIGHT_QUERY_PARAM, API_KEY_HIGHLIGHT_VALUE)
  }
  return `/api-providers?${params.toString()}`
}

/**
 * Route to Provider Config with one provider already selected — where a "set your API key"
 * prompt should send the user, so the field they need to fill in is already on screen.
 */
export function buildProviderConfigRoute(
  providerId: string,
  options?: ProviderConfigRouteOptions,
): `/${string}` {
  const params = new URLSearchParams({
    [SECTION_QUERY_PARAM]: PROVIDER_CONFIG_SECTION_ID,
    [PROVIDER_QUERY_PARAM]: providerId,
  })
  return buildProviderConfigRouteFrom(params, options)
}

/** The same destination addressed by provider type rather than by id. */
export function buildProviderTypeConfigRoute(
  providerType: APIProviderTypes,
  options?: ProviderConfigRouteOptions,
): `/${string}` {
  const params = new URLSearchParams({
    [SECTION_QUERY_PARAM]: PROVIDER_CONFIG_SECTION_ID,
    [PROVIDER_TYPE_QUERY_PARAM]: providerType,
  })
  return buildProviderConfigRouteFrom(params, options)
}

export function getRequestedProviderId(search: string): string | null {
  const providerId = new URLSearchParams(search).get(PROVIDER_QUERY_PARAM)?.trim()
  return providerId ? providerId : null
}

/**
 * Left as a plain string for the caller to validate against `isAPIProvider`: this module is
 * imported by the background and by content scripts, and only the reader needs the provider table.
 */
export function getRequestedProviderType(search: string): string | null {
  const providerType = new URLSearchParams(search).get(PROVIDER_TYPE_QUERY_PARAM)?.trim()
  return providerType ? providerType : null
}

export function shouldHighlightApiKey(search: string): boolean {
  return new URLSearchParams(search).get(HIGHLIGHT_QUERY_PARAM) === API_KEY_HIGHLIGHT_VALUE
}

/** The tabs of the custom action editor, in display order. */
export const CUSTOM_ACTION_EDITOR_TABS = ["config", "save"] as const

export type CustomActionEditorTab = (typeof CUSTOM_ACTION_EDITOR_TABS)[number]

// What links made before the "Save to" tab held more than the Notebase call
// it: that tab, with the Notebase card open.
const CUSTOM_ACTION_EDITOR_TAB_ALIASES: Readonly<
  Record<string, { tab: CustomActionEditorTab; card: SaveDestination }>
> = {
  notebase: { tab: "save", card: "notebase" },
}

/** Names the custom action the editor should open. */
export const CUSTOM_ACTION_ID_QUERY_PARAM = "actionId"

/** Names the editor tab to show once the action is open. */
export const CUSTOM_ACTION_TAB_QUERY_PARAM = "tab"

/** Opens the "add action" dialog. */
export const CUSTOM_ACTION_ADD_QUERY_PARAM = "addAction"

/** On the "Save to" tab, names the destination card to open. */
export const CUSTOM_ACTION_CARD_QUERY_PARAM = "card"

/** The `id` on the Layout heading in the Config tab, so `?section=` can reach it. */
export const CUSTOM_ACTION_LAYOUT_SECTION_ID = "custom-actions-layout"

/**
 * The `id` on the "Save to" tab trigger, where the Notebase settings are, so
 * `?section=` can reach it.
 */
export const CUSTOM_ACTION_NOTEBASE_SECTION_ID = "custom-actions-notebase"

/** The `id` on a destination's card in the "Save to" tab, for a scroll to reach it. */
export function getSaveToCardId(destination: SaveDestination): string {
  return `custom-actions-save-${destination}`
}

/** Names a connected app: its card in the Connected apps section, which the page scrolls to. */
export const CONNECTED_APP_QUERY_PARAM = "app"

/** What a link to an app's card is for, done for the action the link names. */
export const CONNECTED_APP_INTENT_QUERY_PARAM = "intent"

export const CONNECTED_APP_INTENTS = ["connect", "enable"] as const
export type ConnectedAppIntent = (typeof CONNECTED_APP_INTENTS)[number]

/** The `id` on the Connected apps section of the custom actions page. */
export const CONNECTED_APPS_SECTION_ID = "connected-apps"

/** The `id` on an app's card in that section, for `?section=` to scroll to. */
export function getConnectedAppCardId(app: ConnectedAppId): string {
  return `${CONNECTED_APPS_SECTION_ID}-${app}`
}

/**
 * Route to an app's card in the Connected apps section. With an intent and an
 * action, the page connects the app for it, or turns it on for it.
 */
export function buildConnectedAppRoute(
  app: ConnectedAppId,
  options?: { intent?: ConnectedAppIntent; actionId?: string },
): `/${string}` {
  const params = new URLSearchParams({
    [SECTION_QUERY_PARAM]: getConnectedAppCardId(app),
    [CONNECTED_APP_QUERY_PARAM]: app,
  })
  if (options?.intent) params.set(CONNECTED_APP_INTENT_QUERY_PARAM, options.intent)
  if (options?.actionId) params.set(CUSTOM_ACTION_ID_QUERY_PARAM, options.actionId)
  return `/custom-actions?${params.toString()}`
}

export interface CustomActionOptionsRouteOptions {
  /** Left out, the editor opens on its first tab. */
  tab?: CustomActionEditorTab
  /** On the "Save to" tab, the destination whose card opens. */
  card?: SaveDestination
  /**
   * Prefix the route with `/options.html#`, for callers that build the extension URL themselves
   * instead of going through `openOptionsPage`.
   */
  full?: boolean
}

/** Route to the custom action editor with one action selected, optionally on a given tab. */
export function buildCustomActionOptionsRoute(
  actionId: string,
  options?: CustomActionOptionsRouteOptions & { full?: false },
): `/${string}`
export function buildCustomActionOptionsRoute(
  actionId: string,
  options: CustomActionOptionsRouteOptions & { full: true },
): `/options.html#/${string}`
export function buildCustomActionOptionsRoute(
  actionId: string,
  options?: CustomActionOptionsRouteOptions,
): `/${string}` {
  // encodeURIComponent rather than URLSearchParams: existing links spell a space `%20`, not `+`.
  const id = encodeURIComponent(actionId)
  let route: `/${string}` = `/custom-actions?${CUSTOM_ACTION_ID_QUERY_PARAM}=${id}`
  if (options?.tab) {
    route = `${route}&${CUSTOM_ACTION_TAB_QUERY_PARAM}=${options.tab}`
  }
  if (options?.card) {
    route = `${route}&${CUSTOM_ACTION_CARD_QUERY_PARAM}=${options.card}`
  }
  return options?.full ? `/options.html#${route}` : route
}

/** Route to the custom action page with the "add action" dialog already open. */
export function buildAddCustomActionOptionsRoute(): `/${string}` {
  return `/custom-actions?${CUSTOM_ACTION_ADD_QUERY_PARAM}=1`
}

/** The options page that has a switch for every feature. */
export const SIMPLE_MODE_PATH = "/advanced/simple-mode"

/**
 * The id of the simple mode page's list of switches, for `?section=` to open the page at the
 * whole list. A row's own id lights that row up as the one a link pointed at.
 */
export const SIMPLE_MODE_SECTION_ID = "simple-mode"

/** The id of a feature's row on the simple mode page, for `?section=` to scroll to. */
export function getSimpleModeRowId(id: FeatureId): string {
  return `simple-mode-${id.replaceAll(".", "-")}`
}

/** Route to a feature's switch on the simple mode page, for opening the options page at it. */
export function buildSimpleModeRowRoute(id: FeatureId): `/${string}` {
  const params = new URLSearchParams({ [SECTION_QUERY_PARAM]: getSimpleModeRowId(id) })
  return `${SIMPLE_MODE_PATH}?${params.toString()}`
}

/**
 * The id of the simple mode page's switch for the cards that introduce features on websites, in
 * the page's Tips section.
 */
export const SITE_INTROS_SECTION_ID = "site-intros"

/** Route to that switch: where a card's "Hide tips" takes someone to turn the cards off. */
export function buildSiteIntrosSettingRoute(): `/${string}` {
  const params = new URLSearchParams({ [SECTION_QUERY_PARAM]: SITE_INTROS_SECTION_ID })
  return `${SIMPLE_MODE_PATH}?${params.toString()}`
}

function parseCustomActionEditorTab(
  value: string | null,
): { tab: CustomActionEditorTab; card?: SaveDestination } | null {
  const tab = value?.trim()
  if (!tab) return null
  const known = CUSTOM_ACTION_EDITOR_TABS.find((item) => item === tab)
  return known ? { tab: known } : (CUSTOM_ACTION_EDITOR_TAB_ALIASES[tab] ?? null)
}

function parseSaveDestination(value: string | null): SaveDestination | null {
  const card = value?.trim()
  return card === "notebase" || card === "anki" || card === "maimemo" ? card : null
}

function parseConnectedApp(value: string | null): ConnectedAppId | null {
  const app = value?.trim()
  return app === "anki" || app === "maimemo" ? app : null
}

function parseConnectedAppIntent(value: string | null): ConnectedAppIntent | null {
  const intent = value?.trim()
  return CONNECTED_APP_INTENTS.find((item) => item === intent) ?? null
}

export interface CustomActionDeepLink {
  /** The action to open, or, in a link to an app's card, the one the link is for. */
  actionId: string | null
  /** Null when the link names no tab, or one this version does not have. */
  tab: CustomActionEditorTab | null
  /** On the "Save to" tab, the destination card to open. */
  card: SaveDestination | null
  /** In a link without a tab, the app whose card in Connected apps it opens. */
  app: ConnectedAppId | null
  intent: ConnectedAppIntent | null
  /** `search` with the custom action params removed: `""` or `?…`. */
  remainingSearch: string
}

/**
 * Reads the custom action params out of `search` and strips them. Returns null when there are
 * none, so running it again on `remainingSearch` is a no-op: a link applies once, not per render.
 */
export function consumeCustomActionDeepLink(search: string): CustomActionDeepLink | null {
  const params = new URLSearchParams(search)
  const keys = [
    CUSTOM_ACTION_ID_QUERY_PARAM,
    CUSTOM_ACTION_TAB_QUERY_PARAM,
    CUSTOM_ACTION_ADD_QUERY_PARAM,
    CUSTOM_ACTION_CARD_QUERY_PARAM,
    CONNECTED_APP_QUERY_PARAM,
    CONNECTED_APP_INTENT_QUERY_PARAM,
  ]
  if (!keys.some((key) => params.has(key))) {
    return null
  }

  const actionId = params.get(CUSTOM_ACTION_ID_QUERY_PARAM)?.trim() || null
  const parsedTab = parseCustomActionEditorTab(params.get(CUSTOM_ACTION_TAB_QUERY_PARAM))
  const tab = parsedTab?.tab ?? null
  const card =
    tab === "save"
      ? (parseSaveDestination(params.get(CUSTOM_ACTION_CARD_QUERY_PARAM)) ??
        parsedTab?.card ??
        null)
      : null
  const app = parseConnectedApp(params.get(CONNECTED_APP_QUERY_PARAM))
  const intent = parseConnectedAppIntent(params.get(CONNECTED_APP_INTENT_QUERY_PARAM))
  for (const key of keys) {
    params.delete(key)
  }
  const remaining = params.toString()
  return { actionId, tab, card, app, intent, remainingSearch: remaining ? `?${remaining}` : "" }
}

/**
 * Closes the popup if that is where it was called, once it has opened a tab. A
 * computer's browser closes it as the tab takes focus, but not Safari, and on
 * Android neither Edge nor Firefox, which leave it in front of the new tab.
 */
export function closePopupIfHere() {
  // `openOptionsPage` runs in the background too, a service worker in Chrome.
  if (typeof window === "undefined") return
  // Not `tabs.getCurrent()`: in the popup, Safari answers with the tab the
  // popup belongs to, as it does in a tab. A content script has no `getViews`.
  if (browser.extension?.getViews?.({ type: "popup" }).includes(window)) window.close()
}

/**
 * Opens `url` in a new tab from one of the extension's pages. In Safari,
 * `window.open` in the popup opens a new window instead of a tab.
 */
export async function openInNewTab(url: string) {
  if (isInPageFrame()) {
    await sendMessage("openPage", { url })
    return
  }
  await browser.tabs.create({ url })
  closePopupIfHere()
}

/**
 * Starts a mail to `address`, from the popup. Firefox on Android opens the address's website when
 * `tabs.create` is given a `mailto:`, and nothing when the popup goes to one: there only a web
 * page gets to the mail app.
 */
export async function openMailTo(address: string) {
  const url = `mailto:${address}`
  if (import.meta.env.BROWSER !== "firefox" || !isPhoneOrTabletBrowser()) {
    await openInNewTab(url)
    return
  }
  if (isInPageFrame()) {
    window.open(url, "_top")
    return
  }
  try {
    const [tab] = await browser.tabs.query({ active: true, currentWindow: true })
    await browser.scripting.executeScript({
      target: { tabId: tab!.id! },
      func: (to: string) => {
        window.location.href = to
      },
      args: [url],
    })
    window.close()
  } catch {
    // No web page behind the popup, or one closed to extensions. This page has the address too.
    await openOptionsPage({ route: "/help-and-community" })
  }
}

export async function openOptionsPage(options?: OpenOptionsPageOptions) {
  if (isInPageFrame()) {
    await sendMessage("openOptionsPage", options)
    return
  }
  const route = options?.route ?? ""

  try {
    await browser.tabs.create({
      active: true,
      url: browser.runtime.getURL(`/options.html${route ? `#${route}` : ""}`),
    })
  } catch (error) {
    if (!browser.runtime.openOptionsPage) {
      throw error
    }
    await browser.runtime.openOptionsPage()
  }
  closePopupIfHere()
}
