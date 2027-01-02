import { IconReload } from "@tabler/icons-react"
import { useAtomValue } from "jotai"
import { use } from "react"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/base-ui/tooltip"
import { configAtom } from "@/utils/atoms/config"
import { getRandomUUID } from "@/utils/crypto-polyfill"
import {
  translateNodesBilingualMode,
  translateNodeTranslationOnlyMode,
} from "@/utils/host/translate/node-manipulation"
import { ShadowWrapperContext } from "@/utils/react-shadow-host/create-shadow-host"

export function RetryButton({ nodes }: { nodes: ChildNode[] }) {
  const shadowWrapper = use(ShadowWrapperContext)
  const config = useAtomValue(configAtom)
  const translationMode = config.pageTranslation.mode

  const handleRetry = async () => {
    const walkId = getRandomUUID()
    if (translationMode === "bilingual") {
      await translateNodesBilingualMode(nodes, walkId, config, false, false, false, true)
    } else if (translationMode === "translationOnly") {
      await translateNodeTranslationOnlyMode(nodes, walkId, config, false, false, true)
    }
  }

  return (
    <Tooltip>
      <TooltipTrigger render={<button type="button" onClick={handleRetry} />}>
        <IconReload className="size-4 text-link hover:opacity-80" />
      </TooltipTrigger>
      <TooltipContent container={shadowWrapper} side="bottom" className="notranslate">
        Retry translation
      </TooltipContent>
    </Tooltip>
  )
}
