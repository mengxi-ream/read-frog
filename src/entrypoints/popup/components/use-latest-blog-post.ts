import type { LatestBlogPost } from "@/utils/blog"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useEffect, useRef } from "react"
import { env } from "@/env"
import { useLatestBlogPostQuery } from "@/hooks/use-latest-blog-post-query"
import { getLastViewedBlogDate, hasNewBlogPost, saveLastViewedBlogDate } from "@/utils/blog"
import { openInNewTab } from "@/utils/navigation"

/**
 * The post waits for the reader's plan, which each popup asks the server for again. A click in
 * that moment waits this long for the post before it settles for the blog's index; without a
 * limit, a billing request that hangs would leave the click doing nothing.
 */
export const OPEN_WAIT_FOR_POST_MS = 3000

/**
 * The newest post on the Read Frog blog, for the More menu's "What's New": whether there is one
 * the user has not opened yet, and how to open it, which also marks it read.
 */
export function useLatestBlogPost() {
  const queryClient = useQueryClient()

  const { data: lastViewedDate } = useQuery({
    queryKey: ["last-viewed-blog-date"],
    queryFn: getLastViewedBlogDate,
  })

  const { data: latestBlogPost } = useLatestBlogPostQuery()

  const postArrived = useRef<((post: LatestBlogPost | null) => void) | null>(null)
  useEffect(() => {
    if (latestBlogPost !== undefined) postArrived.current?.(latestBlogPost)
  }, [latestBlogPost])

  const waitForPost = () =>
    new Promise<LatestBlogPost | null>((resolve) => {
      const timer = setTimeout(() => {
        postArrived.current = null
        resolve(null)
      }, OPEN_WAIT_FOR_POST_MS)
      postArrived.current = (post) => {
        clearTimeout(timer)
        postArrived.current = null
        resolve(post)
      }
    })

  const open = async () => {
    const post = latestBlogPost === undefined ? await waitForPost() : latestBlogPost
    if (post) {
      await saveLastViewedBlogDate(post.date)
      await queryClient.invalidateQueries({ queryKey: ["last-viewed-blog-date"] })
    }
    // The latest post itself when there is one, the blog's index otherwise.
    const blogUrl = post?.url ? `${env.WXT_WEBSITE_URL}${post.url}` : `${env.WXT_WEBSITE_URL}/blog`
    await openInNewTab(blogUrl)
  }

  return {
    hasNewPost: hasNewBlogPost(lastViewedDate ?? null, latestBlogPost?.date ?? null),
    open,
  }
}
