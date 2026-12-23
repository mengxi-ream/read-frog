import { useQuery } from "@tanstack/react-query"
import { useAtomValue } from "jotai"
import { useAccountAudience } from "@/components/user-account-menu/shared"
import { env } from "@/env"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { getBlogLocaleFromUILanguage, getLatestBlogDate } from "@/utils/blog"
import { version } from "../../package.json"

/** The newest Read Frog blog post for whoever is reading, in their language. */
export function useLatestBlogPostQuery() {
  const uiLanguage = useAtomValue(configFieldsAtomMap.uiLanguage)
  const blogLocale = getBlogLocaleFromUILanguage(uiLanguage)
  const audience = useAccountAudience()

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
