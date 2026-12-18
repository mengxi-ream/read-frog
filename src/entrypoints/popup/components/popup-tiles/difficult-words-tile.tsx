import type { DifficultWordsAccess, DifficultWordsTabState } from "@/utils/difficult-words/types"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useAtomValue } from "jotai"
import { useEffect, useState } from "react"
import { browser } from "#imports"
import { highlight } from "@/components/icons/animated/defs"
import { toastManager } from "@/components/ui/base-ui/toast"
import { Tooltip, TooltipTrigger } from "@/components/ui/base-ui/tooltip"
import { openLogIn } from "@/components/user-account-menu/shared"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { getDifficultWordsShortcut } from "@/utils/constants/difficult-words"
import { i18n } from "@/utils/i18n"
import { sendMessage } from "@/utils/message"
import { formatHotkeyParts } from "@/utils/os"
import { isShortcutEmpty } from "@/utils/shortcut"
import { cn } from "@/utils/styles/utils"
import { isPageTranslatedAtom } from "../../atoms/auto-translate"
import { isIgnoreTabAtom } from "../../atoms/ignore"
import {
  isCurrentSiteInBlacklistAtom,
  isCurrentSiteInWhitelistAtom,
} from "../../atoms/site-control"
import { TileButton, TileTooltipContent } from "./tile"

/** While the page is being marked, its count is read again this often. */
const STATE_POLL_MS = 1_000
const NOT_STARTED: DifficultWordsTabState = { enabled: false, count: 0 }

/**
 * Whether the tile shows: to every account but one the server keeps difficult words from
 * while it is in testing, and there too while the page is marked, so the marks can be cleared.
 * Shown while the account's answer is on its way, so the row does not change under the cursor.
 */
export function isDifficultWordsTileShown(
  access: DifficultWordsAccess | undefined,
  state: DifficultWordsTabState,
): boolean {
  return access !== "denied" || state.enabled
}

function useActiveTabId() {
  const [tabId, setTabId] = useState<number | null>(null)
  useEffect(() => {
    void browser.tabs.query({ active: true, currentWindow: true }).then(([tab]) => {
      setTabId(tab?.id ?? null)
    })
  }, [])
  return tabId
}

/** The marking on the active tab, and the way to start or clear it. */
export function useDifficultWordsScan(enabled: boolean) {
  const queryClient = useQueryClient()
  const tabId = useActiveTabId()
  const stateKey = ["difficultWordsState", tabId] as const
  const { data: state = NOT_STARTED } = useQuery({
    queryKey: stateKey,
    queryFn: () => sendMessage("getDifficultWordsState", undefined, { tabId: tabId!, frameId: 0 }),
    enabled: enabled && tabId !== null,
    refetchInterval: (query) => (query.state.data?.enabled ? STATE_POLL_MS : false),
    retry: false,
    meta: { suppressToast: true },
  })
  const toggle = useMutation({
    mutationFn: (next: boolean) =>
      sendMessage("setDifficultWordsEnabled", { enabled: next }, { tabId: tabId!, frameId: 0 }),
    onSuccess: (next) => queryClient.setQueryData(stateKey, next),
    // The page never answered: Read Frog is not running in it. The state
    // read failing alone says nothing, as the page may still be loading.
    onError: () => {
      toastManager.add({
        type: "error",
        title: i18n.t("difficultWords.unavailableHere"),
        description: i18n.t("difficultWords.unavailableHereHint"),
      })
    },
    meta: { suppressToast: true },
  })
  return { tabId, state, toggle }
}

/**
 * Marks the difficult words on the page, or clears them. Its name stays the same either way,
 * so the row keeps its width; marking shows in its colour and the count in its corner. A
 * signed-out reader is sent to log in.
 */
export function DifficultWordsTile({
  access,
  scan,
}: {
  access: DifficultWordsAccess | undefined
  scan: ReturnType<typeof useDifficultWordsScan>
}) {
  const difficultWords = useAtomValue(configFieldsAtomMap.difficultWords)
  const isPageTranslated = useAtomValue(isPageTranslatedAtom)
  const pageTranslation = useAtomValue(configFieldsAtomMap.pageTranslation)
  const isIgnoreTab = useAtomValue(isIgnoreTabAtom)
  const { mode } = useAtomValue(configFieldsAtomMap.siteControl)
  const isCurrentSiteInWhitelist = useAtomValue(isCurrentSiteInWhitelistAtom)
  const isCurrentSiteInBlacklist = useAtomValue(isCurrentSiteInBlacklistAtom)
  const { tabId, state, toggle } = scan
  const name = i18n.t("difficultWords.name")

  if (access === "signedOut" && !state.enabled) {
    return (
      <Tooltip>
        <TooltipTrigger render={<TileButton icon={highlight} label={name} onClick={openLogIn} />} />
        <TileTooltipContent>{i18n.t("popup.tiles.difficultWords.signedOut")}</TileTooltipContent>
      </Tooltip>
    )
  }

  const isSiteBlocked = mode === "whitelist" ? !isCurrentSiteInWhitelist : isCurrentSiteInBlacklist
  // Clearing stays possible whatever the page turned into since.
  const blockedReason = state.enabled
    ? null
    : isIgnoreTab || isSiteBlocked
      ? i18n.t("difficultWords.unavailableHere")
      : isPageTranslated && pageTranslation.mode === "translationOnly"
        ? i18n.t("difficultWords.translationOnlyUnavailable")
        : null
  const isBlocked = blockedReason !== null || tabId === null
  const shortcut = getDifficultWordsShortcut(difficultWords)
  const keys = blockedReason || isShortcutEmpty(shortcut) ? [] : formatHotkeyParts(shortcut)

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <TileButton
            icon={highlight}
            label={name}
            variant={state.enabled ? "outline-accent" : "outline"}
            aria-label={
              state.enabled ? i18n.t("difficultWords.clearCount", [String(state.count)]) : name
            }
            aria-pressed={state.enabled}
            aria-disabled={isBlocked || undefined}
            className={cn(isBlocked && "cursor-not-allowed opacity-50")}
            onClick={() => {
              if (isBlocked || toggle.isPending) return
              toggle.mutate(!state.enabled)
            }}
          />
        }
      >
        {/* Out of flow, on the icon box's corner, so the icon and the name keep their places. */}
        {state.enabled && (
          <span className="absolute -top-2 -right-1.5 rounded-full bg-accent px-1.5 font-mono text-[11px] leading-4 text-accent-foreground tabular-nums">
            {state.count}
          </span>
        )}
      </TooltipTrigger>
      <TileTooltipContent keys={keys}>
        {blockedReason ??
          (state.enabled
            ? i18n.t("difficultWords.clearTooltip")
            : i18n.t("difficultWords.scanTooltip"))}
      </TileTooltipContent>
    </Tooltip>
  )
}
