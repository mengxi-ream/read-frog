import type { Config } from "@/types/config/config"
import { dequal } from "dequal"
import { storage } from "#imports"
import { CONFIG_STORAGE_KEY } from "@/utils/constants/config"

/** As stored: a config an older version wrote may lack some of these. */
function getLanguageSettings(config: Config | null) {
  return [
    config?.language?.targetCode,
    config?.videoSubtitles?.skipLanguages,
    config?.videoSubtitles?.preferTargetLanguageTrack,
  ]
}

/** Tells when a setting changes that decides which captions are shown, or whether translated. */
export class LanguageSettingsWatch {
  private unwatch: (() => void) | null = null

  constructor(private readonly onChange: () => void) {}

  start() {
    this.unwatch ??= storage.watch<Config>(`local:${CONFIG_STORAGE_KEY}`, (next, previous) => {
      if (next && !dequal(getLanguageSettings(next), getLanguageSettings(previous))) this.onChange()
    })
  }

  stop() {
    this.unwatch?.()
    this.unwatch = null
  }
}
