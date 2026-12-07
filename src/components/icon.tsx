import type { IconProps } from "@iconify/react"
// The one place that may import Iconify's Icon; .oxlintrc.json sends everyone else here.
// oxlint-disable-next-line eslint/no-restricted-imports
import { addCollection, Icon as IconifyIcon } from "@iconify/react"
import { BUNDLED_ICON_SETS } from "@/utils/iconify/bundled-icons.generated"

for (const set of BUNDLED_ICON_SETS) addCollection(set)

/**
 * An icon named by a string, for names that are data: a Custom AI Action's icon, the icon
 * picker's list, a brand logo. Interface icons are Tabler components instead.
 *
 * Every name the code spells out ships in the bundle above, and `ssr` lets Iconify draw it on the
 * first render: without it, Iconify renders an empty span first and swaps the icon in after
 * mounting, even when its data is already here. A name only a user typed still loads from the
 * network.
 */
export function Icon(props: IconProps) {
  return <IconifyIcon ssr {...props} />
}
