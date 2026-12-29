import { camelCase } from "case-anything"
import { resources } from "@/utils/i18n/resources"

const descriptionsByType = new Map<string, ReadonlySet<string>>()

/**
 * The descriptions a default provider is given at install, in every interface
 * language: one installed in Chinese has the Chinese one, and that is not a
 * change the user made. Read from the bundled locale files, not through
 * i18next, so the answer does not depend on whether i18n has started yet.
 */
export function defaultProviderDescriptions(providerType: string): ReadonlySet<string> {
  let descriptions = descriptionsByType.get(providerType)
  if (!descriptions) {
    const key = camelCase(providerType)
    descriptions = new Set(
      Object.values(resources).flatMap((resource) => {
        const description = (resource.translation as any)?.options?.apiProviders?.providers
          ?.description?.[key]
        return typeof description === "string" && description ? [description] : []
      }),
    )
    descriptionsByType.set(providerType, descriptions)
  }
  return descriptions
}
