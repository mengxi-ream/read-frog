import type { AccountAudience } from "@/components/user-account-menu/shared"
import { useQuery } from "@tanstack/react-query"
import { useAtomValue } from "jotai"
import { useState } from "react"
import { useAccountAudience } from "@/components/user-account-menu/shared"
import { env } from "@/env"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { getBlogLocaleFromUILanguage, getLatestBlogDate } from "@/utils/blog"
import { version } from "../../package.json"

/**
 * better-auth puts a signed-out session back to pending each time it reads it again, as it does
 * whenever the tab is shown again. Holding the last settled audience keeps the post on screen
 * then, instead of taking it away and bringing it back.
 */
function useSettledAudience(): AccountAudience | null | undefined {
  const audience = useAccountAudience()
  const [settled, setSettled] = useState(audience)
  if (audience !== undefined && audience !== settled) setSettled(audience)
  return audience === undefined ? settled : audience
}

/** The newest Read Frog blog post for whoever is reading, in their language. */
export function useLatestBlogPostQuery() {
  const uiLanguage = useAtomValue(configFieldsAtomMap.uiLanguage)
  const blogLocale = getBlogLocaleFromUILanguage(uiLanguage)
  const audience = useSettledAudience()

  return useQuery({
    queryKey: ["latest-blog-post", blogLocale, audience],
    queryFn: () =>
      getLatestBlogDate(
        `${env.WXT_WEBSITE_URL}/api/blog/latest`,
        blogLocale,
        version,
        audience ?? undefined,
      ),
    // Asked before the audience settles, it would show one post and then swap it for another.
    enabled: audience !== undefined,
  })
}
