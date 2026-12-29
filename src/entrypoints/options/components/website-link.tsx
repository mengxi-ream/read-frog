import type { ReactNode } from "react"
import { IconExternalLink } from "@tabler/icons-react"
import { buttonVariants } from "@/components/ui/base-ui/button"
import { env } from "@/env"
import { cn } from "@/utils/styles/utils"

/**
 * A button that opens a page of the Read Frog website in a new tab. `default` is the solid one,
 * for the action a page leads with.
 */
export function WebsiteLink({
  path,
  variant = "outline",
  children,
}: {
  path: string
  variant?: "outline" | "default"
  children: ReactNode
}) {
  return (
    <a
      href={new URL(path, env.WXT_WEBSITE_URL).href}
      target="_blank"
      rel="noopener noreferrer"
      className={cn(buttonVariants({ variant, size: "sm" }))}
    >
      <IconExternalLink />
      {children}
    </a>
  )
}
