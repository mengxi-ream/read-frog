import type { ComponentProps } from "react"
import { IconSvg } from "./animated/animated-icon"
import { translate } from "./animated/defs"

/** The translate icon, still. */
export function TranslateIcon(props: Omit<ComponentProps<"svg">, "children">) {
  return <IconSvg icon={translate} {...props} />
}
