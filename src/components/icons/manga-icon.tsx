import type { ComponentProps } from "react"
import { IconSvg } from "./animated/animated-icon"
import { manga } from "./animated/defs"

/** Manga translation's icon, still: a page with a speech bubble. */
export function MangaIcon(props: Omit<ComponentProps<"svg">, "children">) {
  return <IconSvg icon={manga} {...props} />
}
