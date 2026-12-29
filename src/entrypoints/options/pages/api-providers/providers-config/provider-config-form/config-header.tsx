import type { APIProviderTypes } from "@read-frog/providers"
import { PROVIDER_GROUPS, SPECIFIC_TUTORIAL_PROVIDER_TYPES } from "@read-frog/providers"
import ProviderIcon from "@/components/provider-icon"
import { useTheme } from "@/components/providers/theme-provider"
import { buttonVariants } from "@/components/ui/base-ui/button"
import { env } from "@/env"
import { PROVIDER_ITEMS, getProviderItemName } from "@/utils/constants/providers"
import { i18n } from "@/utils/i18n"
import { cn } from "@/utils/styles/utils"

export function ConfigHeader({
  providerType,
  apiKey,
}: {
  providerType: APIProviderTypes
  apiKey?: string
}) {
  const tutorialUrl = getHowToConfigureURL(providerType)
  const { theme } = useTheme()
  const providerItem = PROVIDER_ITEMS[providerType]
  const sponsor = providerItem.sponsor?.sponsoring ? providerItem.sponsor : undefined
  const sponsorReferUrl = sponsor?.referUrl
  const providerWebsiteUrl = sponsorReferUrl ?? providerItem.website
  const hasAPIKey = typeof apiKey === "string" && apiKey.length > 0
  const shouldShowSponsorCTA = sponsorReferUrl && !hasAPIKey

  return (
    <div className="flex items-start justify-between">
      <a
        href={providerWebsiteUrl}
        className="flex items-center gap-2"
        target="_blank"
        rel="noreferrer"
      >
        <ProviderIcon
          logo={providerItem.logo(theme)}
          name={getProviderItemName(providerType)}
          size="base"
          className="group hover:cursor-pointer"
          textClassName="font-medium group-hover:text-link"
        />
      </a>
      {shouldShowSponsorCTA ? (
        <a
          href={sponsorReferUrl}
          target="_blank"
          rel="noreferrer"
          className={cn(buttonVariants({ variant: "accent", size: "sm" }))}
        >
          {i18n.t((sponsor?.ctaI18nKey ?? "options.apiProviders.sponsorCta") as never)}
        </a>
      ) : (
        tutorialUrl && (
          <a
            href={tutorialUrl}
            className="text-xs text-link hover:opacity-90"
            target="_blank"
            rel="noreferrer"
          >
            {i18n.t("options.apiProviders.howToConfigure")}
          </a>
        )
      )}
    </div>
  )
}

function getHowToConfigureURL(providerType: APIProviderTypes): string | undefined {
  if (SPECIFIC_TUTORIAL_PROVIDER_TYPES.includes(providerType)) {
    return `${env.WXT_WEBSITE_URL}/docs/providers/${providerType}`
  }
  const groupSlug = getProviderGroupSlug(providerType)
  if (!groupSlug) return undefined

  return `${env.WXT_WEBSITE_URL}/docs/providers/${groupSlug}`
}

function getProviderGroupSlug(providerType: APIProviderTypes): string | undefined {
  for (const group of Object.values(PROVIDER_GROUPS)) {
    if ((group.types as readonly APIProviderTypes[]).includes(providerType)) {
      return group.tutorialSlug
    }
  }
  return undefined
}
