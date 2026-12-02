import { truncateText } from "@/utils/truncate-text"

export const WEB_PAGE_CONTENT_CHAR_LIMIT = 2000

export function truncateWebPageContent(text: string): string {
  return truncateText(text, WEB_PAGE_CONTENT_CHAR_LIMIT)
}
