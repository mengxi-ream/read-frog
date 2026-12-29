import type { LiveCaptionsLanguage } from "./protocol"
import type { Config } from "@/types/config/config"
import { storage } from "#imports"
import { getLocalConfig } from "@/utils/config/storage"
import { CONFIG_STORAGE_KEY, DEFAULT_CONFIG } from "@/utils/constants/config"

/** The language being spoken, as last chosen: a start by key or menu has nowhere to ask. */
export async function getLiveCaptionsLanguage(): Promise<LiveCaptionsLanguage> {
  return ((await getLocalConfig()) ?? DEFAULT_CONFIG).liveCaptions.sourceLanguage
}

export function watchLiveCaptionsLanguage(onChange: (language: LiveCaptionsLanguage) => void) {
  // As stored, so a config from before `liveCaptions` has none.
  type StoredConfig = Partial<Config> | null
  return storage.watch<StoredConfig>(`local:${CONFIG_STORAGE_KEY}`, (config, previous) => {
    const language = config?.liveCaptions?.sourceLanguage
    if (language && language !== previous?.liveCaptions?.sourceLanguage) onChange(language)
  })
}
