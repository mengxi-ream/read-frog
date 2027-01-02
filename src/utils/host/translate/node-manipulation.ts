import type { Config } from "@/types/config/config"
import { getRandomUUID } from "@/utils/crypto-polyfill"
import { getDocumentSiteRule } from "@/utils/site-rules/effective"
import { isHTMLElement } from "../dom/filter"
import { walkAndLabelElement } from "../dom/traversal"
import { translateWalkedElement } from "./core/translation-walker"
import { validateTranslationConfigAndToast } from "./translate-text"
import { beginNodeSiteRuleCSSOperation } from "./ui/node-site-rule-css"

// Re-export public APIs
export {
  translateNodes,
  translateNodesBilingualMode,
  translateNodeTranslationOnlyMode,
} from "./core/translation-modes"
export { translateWalkedElement } from "./core/translation-walker"
export { removeAllTranslatedWrapperNodes } from "./dom/translation-cleanup"

/** With `only`, just the run of the node's text that holds it, and not the blocks beside that. */
export async function removeOrShowNodeTranslation(
  node: Element,
  config: Config,
  only?: Node,
): Promise<boolean> {
  if (!isHTMLElement(node)) return false

  const id = getRandomUUID()

  if (
    !validateTranslationConfigAndToast({
      providersConfig: config.providersConfig,
      pageTranslation: config.pageTranslation,
      language: config.language,
    })
  ) {
    return false
  }

  const rootNode = node.getRootNode()
  const styleRoot = rootNode instanceof ShadowRoot ? rootNode : document
  const siteRule = getDocumentSiteRule(config)
  const releaseSiteRuleCSS = await beginNodeSiteRuleCSSOperation(styleRoot, siteRule.injectedCss)

  try {
    walkAndLabelElement(node, id, config)
    await translateWalkedElement(
      node,
      id,
      config,
      true,
      undefined,
      undefined,
      config.pageTranslation.node.forceRetranslation,
      only,
    )
  } finally {
    await releaseSiteRuleCSS()
  }
  return true
}
