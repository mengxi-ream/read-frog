import { getLocalConfig } from "@/utils/config/storage"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { i18n, initI18n } from "@/utils/i18n"
import { setupExtensionPageLogging } from "@/utils/logging/setup"
import { renderPersistentReactRoot } from "@/utils/react-root"
import { applyTheme, getLocalThemeMode, isDarkMode } from "@/utils/theme"
import App from "./app"
import "@fontsource-variable/inter/index.css"
import "@/assets/styles/theme.css"

setupExtensionPageLogging("microphone")

async function initApp() {
  const root = document.getElementById("root")!
  root.className = "text-base antialiased min-h-screen bg-background text-foreground"
  const [config, themeMode] = await Promise.all([getLocalConfig(), getLocalThemeMode()])
  await initI18n((config ?? DEFAULT_CONFIG).uiLanguage)
  document.title = i18n.t("liveCaptions.microphone.listen")
  applyTheme(document.documentElement, isDarkMode(themeMode) ? "dark" : "light")
  renderPersistentReactRoot(root, <App />)
}

void initApp()
