import { IconExternalLink } from "@tabler/icons-react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useCallback, useEffect, useEffectEvent, useState } from "react"
import { BlogPostTypeBadge } from "@/components/badges/blog-post-type-badge"
import { AnimatedIcon } from "@/components/icons/animated/animated-icon"
import { rss } from "@/components/icons/animated/defs"
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/base-ui/popover"
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/base-ui/sidebar"
import { useResolvedAccountPlan } from "@/components/user-account-menu/shared"
import { env } from "@/env"
import { useLatestBlogPostQuery } from "@/hooks/use-latest-blog-post-query"
import {
  buildBilibiliEmbedUrl,
  getLastViewedBlogDate,
  hasNewBlogPost,
  saveLastViewedBlogDate,
} from "@/utils/blog"
import { i18n } from "@/utils/i18n"
import { useGiftDialogHoldsWhatsNew } from "../pages/gift/use-gift-status"

export function WhatsNewFooter() {
  const queryClient = useQueryClient()
  // The post the card is open on, not a boolean: when the plan changes, a different post
  // starts closed and has to pass the checks below to open by itself.
  const [openPostKey, setOpenPostKey] = useState<string | null>(null)
  const plan = useResolvedAccountPlan()
  const giftDialogHolds = useGiftDialogHoldsWhatsNew()

  const { data: lastViewedDate, isFetched: isLastViewedDateFetched } = useQuery({
    queryKey: ["last-viewed-blog-date"],
    queryFn: getLastViewedBlogDate,
  })

  const { data: latestBlogPost, isFetched: isLatestBlogPostFetched } = useLatestBlogPostQuery()

  const markLatestBlogPostViewed = useEffectEvent(async () => {
    if (!latestBlogPost) {
      return
    }

    if (!isLastViewedDateFetched) {
      return
    }

    if (lastViewedDate && lastViewedDate.getTime() >= latestBlogPost.date.getTime()) {
      return
    }

    await saveLastViewedBlogDate(latestBlogPost.date)
    await queryClient.invalidateQueries({ queryKey: ["last-viewed-blog-date"] })
  })

  const latestBlogPostDate = latestBlogPost?.date ?? null
  const latestBlogPostKey = latestBlogPost
    ? `${latestBlogPost.url}:${latestBlogPost.date.toISOString()}`
    : null
  const open = openPostKey !== null && openPostKey === latestBlogPostKey

  const handleOpenChange = useCallback(
    (nextOpen: boolean) => {
      setOpenPostKey(nextOpen ? latestBlogPostKey : null)
    },
    [latestBlogPostKey],
  )

  const openPopover = useEffectEvent((postKey: string | null) => {
    // eslint-disable-next-line react/set-state-in-effect
    setOpenPostKey(postKey)
  })
  const lastViewedDateTimestamp = lastViewedDate?.getTime() ?? null
  // Pro and Ultra already pay, so a sale must not pop open on them; the post
  // stays one click away behind What's New. Hold off until the plan is known,
  // or a paid account would see the sale flash open while billing loads.
  const holdsPromotionBack =
    latestBlogPost?.type === "promotion" &&
    (plan === undefined || plan === "pro" || plan === "ultra")
  // The gift dialog opens once ever; when it does, What's New waits for the next visit
  // rather than stacking on it, and it holds off until the gift status says.
  const shouldAutoOpenPopover =
    isLastViewedDateFetched &&
    isLatestBlogPostFetched &&
    !holdsPromotionBack &&
    !giftDialogHolds &&
    hasNewBlogPost(lastViewedDate ?? null, latestBlogPostDate)

  useEffect(() => {
    if (!shouldAutoOpenPopover) {
      return
    }

    // oxlint-disable-next-line react/set-state-in-effect -- auto-opens the popover once the gate flips
    openPopover(latestBlogPostKey)
  }, [shouldAutoOpenPopover, latestBlogPostKey])

  // Persist the visible post so it doesn't reopen on the next visit.
  useEffect(() => {
    if (!open) {
      return
    }

    void markLatestBlogPostViewed()
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- the dependencies are re-run triggers, not values the effect body reads
  }, [isLastViewedDateFetched, lastViewedDateTimestamp, latestBlogPostKey, open])

  if (!latestBlogPost) {
    return null
  }

  const blogUrl = new URL(
    latestBlogPost.urlOverride ?? latestBlogPost.url,
    env.WXT_WEBSITE_URL,
  ).toString()
  const embedUrl = latestBlogPost.videoUrl ? buildBilibiliEmbedUrl(latestBlogPost.videoUrl) : null
  const imageUrl = embedUrl ? null : latestBlogPost.imageUrl

  return (
    <Popover key={latestBlogPostKey} open={open} onOpenChange={handleOpenChange}>
      <SidebarMenu>
        <SidebarMenuItem>
          <PopoverTrigger
            render={
              <SidebarMenuButton
                aria-label={i18n.t("options.whatsNew.title")}
                tooltip={i18n.t("options.whatsNew.title")}
              />
            }
          >
            <AnimatedIcon icon={rss} />
            <span>{i18n.t("options.whatsNew.title")}</span>
          </PopoverTrigger>
        </SidebarMenuItem>
      </SidebarMenu>

      <PopoverContent
        align="end"
        initialFocus={(openType) => openType === "keyboard"}
        side="top"
        sideOffset={8}
        className="w-[min(24rem,calc(100vw-2rem))] gap-4 p-3"
      >
        {embedUrl && (
          <div className="overflow-hidden rounded-md border bg-black">
            <iframe
              title={latestBlogPost.title}
              src={embedUrl}
              className="aspect-video w-full"
              allow="autoplay; fullscreen; picture-in-picture"
              allowFullScreen
              loading="eager"
              referrerPolicy="strict-origin-when-cross-origin"
              sandbox="allow-popups allow-presentation allow-scripts"
            />
          </div>
        )}
        {imageUrl && (
          <a
            href={blogUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="block overflow-hidden rounded-md border bg-muted"
          >
            <img
              src={imageUrl}
              alt={latestBlogPost.title}
              className="aspect-[1200/630] w-full object-cover"
              loading="eager"
              referrerPolicy="strict-origin-when-cross-origin"
            />
          </a>
        )}

        <PopoverHeader className="gap-2">
          <PopoverTitle>
            {latestBlogPost.type && (
              <BlogPostTypeBadge type={latestBlogPost.type} className="mr-1.5" />
            )}
            <a
              href={blogUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="group hover:underline"
            >
              <span className="min-w-0">
                {latestBlogPost.title}
                <IconExternalLink
                  aria-hidden="true"
                  className="ml-1 inline size-[1em] align-[-0.125em] text-muted-foreground transition-colors group-hover:text-foreground"
                />
              </span>
            </a>
          </PopoverTitle>
          {latestBlogPost.description && (
            <PopoverDescription>{latestBlogPost.description}</PopoverDescription>
          )}
        </PopoverHeader>
      </PopoverContent>
    </Popover>
  )
}
