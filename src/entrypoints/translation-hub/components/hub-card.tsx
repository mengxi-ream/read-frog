import type { ReactNode } from "react"
import type { ResolvedProviderRef } from "@/utils/providers/provider-registry"
import { findHostedAiModel } from "@read-frog/providers"
import { IconChevronDown, IconLoader2 } from "@tabler/icons-react"
import { ModelIcon } from "@/components/llm-providers/model-icon"
import { useBuiltInAiModels } from "@/components/llm-providers/use-built-in-ai-models"
import ProviderIcon from "@/components/provider-icon"
import { useTheme } from "@/components/providers/theme-provider"
import { PROVIDER_ITEMS } from "@/utils/constants/providers"
import { i18n } from "@/utils/i18n"
import { cn } from "@/utils/styles/utils"

/**
 * A result card of the hub: one provider's translation, or its answer to an AI action.
 * `overflow-clip` rounds the corners like `overflow-hidden`, but doesn't make the card a
 * scroll container, which would keep its header from sticking to the page's view.
 */
export function HubCard({ children }: { children: ReactNode }) {
  return <div className="overflow-clip rounded-lg border bg-card">{children}</div>
}

/**
 * The card's label: a tinted strip that names the provider and folds the card, with the
 * card's buttons at the end, so a narrow card has room for a long name. It sticks to the top
 * of the view while its card scrolls under it, so its fill is opaque: the tint mixed with
 * the card.
 */
export function HubCardHeader({
  provider,
  hasContent,
  isExpanded,
  onExpandedChange,
  isPending,
  children,
}: {
  provider: ResolvedProviderRef
  hasContent: boolean
  isExpanded: boolean
  onExpandedChange: (expanded: boolean) => void
  isPending: boolean
  /** The card's buttons. */
  children?: ReactNode
}) {
  return (
    <div
      className={cn(
        "sticky top-0 z-10 flex h-9 items-center gap-1 bg-[color-mix(in_oklab,var(--color-muted)_60%,var(--color-card))] pr-1 pl-2",
        hasContent && isExpanded && "border-b",
      )}
    >
      <button
        type="button"
        onClick={() => onExpandedChange(!isExpanded)}
        disabled={!hasContent}
        aria-expanded={hasContent ? isExpanded : undefined}
        title={
          hasContent
            ? i18n.t(isExpanded ? "translationHub.collapseCard" : "translationHub.expandCard")
            : undefined
        }
        className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-md text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-default"
      >
        <IconChevronDown
          aria-hidden
          className={cn(
            "size-3.5 shrink-0 text-muted-foreground transition-transform duration-150",
            !isExpanded && "-rotate-90",
            !hasContent && "invisible",
          )}
        />
        <HubProviderName provider={provider} />
      </button>
      {isPending && (
        <IconLoader2 className="mr-1.5 size-3.5 shrink-0 animate-spin text-muted-foreground" />
      )}
      {children}
    </div>
  )
}

function HubProviderName({ provider }: { provider: ResolvedProviderRef }) {
  const { theme } = useTheme()
  const { models: builtInAiModels } = useBuiltInAiModels()
  if (provider.kind === "system") {
    return (
      <ModelIcon
        vendor={findHostedAiModel(builtInAiModels, provider.model)?.vendor}
        name={provider.name}
        theme={theme}
        textClassName="truncate text-[13px] font-medium"
      />
    )
  }
  return (
    <ProviderIcon
      logo={PROVIDER_ITEMS[provider.config.provider].logo(theme)}
      name={provider.name}
      size="sm"
      textClassName="truncate text-[13px] font-medium"
    />
  )
}
