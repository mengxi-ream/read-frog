import type { ComponentProps } from "react"
import { IconSvg } from "./animated/animated-icon"
import { translate } from "./animated/defs"

/** The translate icon, still. The options sidebar plays the same drawing's motion. */
export function TranslateIcon(props: Omit<ComponentProps<"svg">, "children">) {
  return <IconSvg icon={translate} {...props} />
}
