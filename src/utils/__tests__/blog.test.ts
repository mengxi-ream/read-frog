import { semanticVersionSchema } from "@read-frog/definitions"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { z } from "zod"
import {
  buildBilibiliEmbedUrl,
  extractBilibiliVideoId,
  getBlogLocaleFromUILanguage,
  getLastViewedBlogDate,
  getLatestBlogDate,
  hasNewBlogPost,
  resolveBlogLocale,
  saveLastViewedBlogDate,
} from "../blog"

const { sendMessageMock } = vi.hoisted(() => ({
  sendMessageMock: vi.fn<(type: string, data: { url: string }) => Promise<unknown>>(),
}))

vi.mock("../message", () => ({
  sendMessage: (type: string, data: { url: string }) => sendMessageMock(type, data),
}))

describe("hasNewBlogPost", () => {
  const baseDate = new Date("2025-01-01")
  const newerDate = new Date("2025-01-02")
  const olderDate = new Date("2024-12-31")

  describe("basic functionality without version check", () => {
    it("should return false if latestDate is null", () => {
      expect(hasNewBlogPost(baseDate, null)).toBe(false)
    })

    it("should return true if lastViewedDate is null and latestDate exists", () => {
      expect(hasNewBlogPost(null, baseDate)).toBe(true)
    })

    it("should return true if latestDate is newer than lastViewedDate", () => {
      expect(hasNewBlogPost(olderDate, newerDate)).toBe(true)
    })

    it("should return false if latestDate is older than lastViewedDate", () => {
      expect(hasNewBlogPost(newerDate, olderDate)).toBe(false)
    })

    it("should return false if dates are equal", () => {
      expect(hasNewBlogPost(baseDate, baseDate)).toBe(false)
    })
  })

  describe("edge cases", () => {
    it("should handle all null/undefined parameters", () => {
      expect(hasNewBlogPost(null, null)).toBe(false)
    })
  })
})

describe("semanticVersionSchema", () => {
  describe("valid versions", () => {
    it("should accept standard semantic versions", () => {
      expect(() => semanticVersionSchema.parse("1.0.0")).not.toThrow()
      expect(() => semanticVersionSchema.parse("1.11.0")).not.toThrow()
      expect(() => semanticVersionSchema.parse("10.20.30")).not.toThrow()
    })

    it("should reject versions with fewer segments", () => {
      expect(() => semanticVersionSchema.parse("1")).toThrow(z.ZodError)
      expect(() => semanticVersionSchema.parse("1.0")).toThrow(z.ZodError)
      expect(() => semanticVersionSchema.parse("1.11")).toThrow(z.ZodError)
    })

    it("should reject versions with more segments", () => {
      expect(() => semanticVersionSchema.parse("1.0.0.0")).toThrow(z.ZodError)
      expect(() => semanticVersionSchema.parse("1.11.0.5")).toThrow(z.ZodError)
    })

    it("should reject zero-padded versions per semver spec", () => {
      // Leading zeros are not allowed in semantic versioning
      expect(() => semanticVersionSchema.parse("1.09.0")).toThrow(z.ZodError)
      expect(() => semanticVersionSchema.parse("01.10.00")).toThrow(z.ZodError)
      expect(() => semanticVersionSchema.parse("1.0.01")).toThrow(z.ZodError)
    })

    it("should accept large version numbers", () => {
      expect(() => semanticVersionSchema.parse("999.999.999")).not.toThrow()
      expect(() => semanticVersionSchema.parse("2025.1.1")).not.toThrow()
    })
  })

  describe("invalid versions", () => {
    it("should reject versions with prefixes", () => {
      expect(() => semanticVersionSchema.parse("v1.0.0")).toThrow(z.ZodError)
      expect(() => semanticVersionSchema.parse("V1.11.0")).toThrow(z.ZodError)
    })

    it("should reject versions with suffixes", () => {
      expect(() => semanticVersionSchema.parse("1.0.0-alpha")).toThrow(z.ZodError)
      expect(() => semanticVersionSchema.parse("1.11.0-beta.1")).toThrow(z.ZodError)
      expect(() => semanticVersionSchema.parse("1.0.0+build.123")).toThrow(z.ZodError)
    })

    it("should reject versions with negative numbers", () => {
      expect(() => semanticVersionSchema.parse("1.-1.0")).toThrow(z.ZodError)
      expect(() => semanticVersionSchema.parse("-1.0.0")).toThrow(z.ZodError)
    })

    it("should reject versions with non-numeric characters", () => {
      expect(() => semanticVersionSchema.parse("1.x.0")).toThrow(z.ZodError)
      expect(() => semanticVersionSchema.parse("a.b.c")).toThrow(z.ZodError)
      expect(() => semanticVersionSchema.parse("1.0.0a")).toThrow(z.ZodError)
    })

    it("should reject empty string", () => {
      expect(() => semanticVersionSchema.parse("")).toThrow(z.ZodError)
    })

    it("should reject versions with special characters", () => {
      expect(() => semanticVersionSchema.parse("1.0!0")).toThrow(z.ZodError)
      expect(() => semanticVersionSchema.parse("1_0_0")).toThrow(z.ZodError)
      expect(() => semanticVersionSchema.parse("1,0,0")).toThrow(z.ZodError)
    })

    it("should reject versions with spaces", () => {
      expect(() => semanticVersionSchema.parse("1 0 0")).toThrow(z.ZodError)
      expect(() => semanticVersionSchema.parse("1.0 .0")).toThrow(z.ZodError)
    })

    it("should reject versions ending with dot", () => {
      expect(() => semanticVersionSchema.parse("1.0.")).toThrow(z.ZodError)
      expect(() => semanticVersionSchema.parse("1.0.0.")).toThrow(z.ZodError)
    })

    it("should reject versions starting with dot", () => {
      expect(() => semanticVersionSchema.parse(".1.0.0")).toThrow(z.ZodError)
    })

    it("should reject versions with consecutive dots", () => {
      expect(() => semanticVersionSchema.parse("1..0.0")).toThrow(z.ZodError)
      expect(() => semanticVersionSchema.parse("1.0..0")).toThrow(z.ZodError)
    })
  })

  describe("error messages", () => {
    it("should provide clear error message for regex validation failure", () => {
      const result = semanticVersionSchema.safeParse("v1.0.0")
      const zodError = result.success ? undefined : result.error

      expect(zodError).toBeInstanceOf(z.ZodError)
      expect(zodError?.issues[0]?.message).toContain("Must be a valid semantic version")
    })

    it("should provide clear error message for negative number validation", () => {
      const result = semanticVersionSchema.safeParse("1.-1.0")
      const zodError = result.success ? undefined : result.error

      expect(zodError).toBeInstanceOf(z.ZodError)
      // Should have both regex and refine errors
      expect(zodError?.issues.length).toBeGreaterThan(0)
    })
  })
})

describe("bilibili helpers", () => {
  const videoUrl =
    "https://www.bilibili.com/video/BV1JoAszwEfF/?vd_source=2c109749b890f71dc77161d6ddf1d5ce"

  it("extracts the BVID from a bilibili watch URL", () => {
    expect(extractBilibiliVideoId(videoUrl)).toBe("BV1JoAszwEfF")
  })

  it("builds an autoplay embed URL from a bilibili watch URL", () => {
    const embedUrl = buildBilibiliEmbedUrl(videoUrl)

    expect(embedUrl).not.toBeNull()

    const parsedUrl = new URL(embedUrl!)
    expect(parsedUrl.origin).toBe("https://player.bilibili.com")
    expect(parsedUrl.pathname).toBe("/player.html")
    expect(parsedUrl.searchParams.get("bvid")).toBe("BV1JoAszwEfF")
    expect(parsedUrl.searchParams.get("autoplay")).toBe("1")
    expect(parsedUrl.searchParams.get("muted")).toBe("1")
  })

  it("returns null when the URL does not contain a bilibili video id", () => {
    expect(buildBilibiliEmbedUrl("https://readfrog.app/blog")).toBeNull()
  })

  it("returns null when the URL is not hosted on bilibili", () => {
    expect(extractBilibiliVideoId("https://readfrog.app/blog?bvid=BV1JoAszwEfF")).toBeNull()
  })
})

describe("resolveBlogLocale", () => {
  it("uses an explicit configured UI language instead of the browser language", () => {
    expect(getBlogLocaleFromUILanguage("zh-CN")).toBe("zh")
    expect(getBlogLocaleFromUILanguage("zh-TW")).toBe("zh-TW")
  })

  it("maps simplified Chinese locales to zh", () => {
    expect(resolveBlogLocale("zh")).toBe("zh")
    expect(resolveBlogLocale("zh-CN")).toBe("zh")
    expect(resolveBlogLocale("zh_Hans")).toBe("zh")
  })

  it("maps traditional Chinese locales to zh-TW", () => {
    expect(resolveBlogLocale("zh-TW")).toBe("zh-TW")
    expect(resolveBlogLocale("zh_Hant")).toBe("zh-TW")
    expect(resolveBlogLocale("zh-HK")).toBe("zh-TW")
    expect(resolveBlogLocale("zh-MO")).toBe("zh-TW")
  })

  it("keeps English as en", () => {
    expect(resolveBlogLocale("en")).toBe("en")
    expect(resolveBlogLocale("en-US")).toBe("en")
  })

  it("maps supported localized blog languages", () => {
    expect(resolveBlogLocale("ja-JP")).toBe("ja")
    expect(resolveBlogLocale("ko-KR")).toBe("ko")
    expect(resolveBlogLocale("vi-VN")).toBe("vi")
    expect(resolveBlogLocale("ru-RU")).toBe("ru")
    expect(resolveBlogLocale("tr-TR")).toBe("tr")
    expect(resolveBlogLocale("es-ES")).toBe("es")
  })

  it("falls back unsupported locales to en", () => {
    expect(resolveBlogLocale("pt-BR")).toBe("en")
    expect(resolveBlogLocale("de")).toBe("en")
  })

  it("falls back empty locale values to en", () => {
    expect(resolveBlogLocale("")).toBe("en")
    expect(resolveBlogLocale("   ")).toBe("en")
    expect(resolveBlogLocale(null)).toBe("en")
    expect(resolveBlogLocale(undefined)).toBe("en")
  })
})

describe("getLatestBlogDate", () => {
  beforeEach(() => {
    sendMessageMock.mockReset()
    sendMessageMock.mockResolvedValue({ status: 200, body: "null" })
  })

  async function requestedUrl(...args: Parameters<typeof getLatestBlogDate>) {
    await getLatestBlogDate(...args)
    return new URL(sendMessageMock.mock.calls[0]![1].url)
  }

  it.each(["guest", "free", "pro", "ultra"] as const)("names the %s audience", async (audience) => {
    const url = await requestedUrl("https://readfrog.app/api/blog/latest", "ja", "1.70.1", audience)

    expect(url.searchParams.get("locale")).toBe("ja")
    expect(url.searchParams.get("extensionVersion")).toBe("1.70.1")
    expect(url.searchParams.get("audience")).toBe(audience)
  })

  it("leaves the audience out when it is unknown", async () => {
    const url = await requestedUrl("https://readfrog.app/api/blog/latest", "en", "1.70.1")

    expect(url.searchParams.has("audience")).toBe(false)
  })

  it("caches each audience's answer under its own URL", async () => {
    await getLatestBlogDate("https://readfrog.app/api/blog/latest", "en", "1.70.1", "free")
    await getLatestBlogDate("https://readfrog.app/api/blog/latest", "en", "1.70.1", "pro")

    const [free, pro] = sendMessageMock.mock.calls.map(([, data]) => data)
    expect(free).toMatchObject({ cacheConfig: { enabled: true } })
    expect(pro).toMatchObject({ cacheConfig: { enabled: true } })
    expect(free!.url).not.toBe(pro!.url)
  })
})

describe("saveLastViewedBlogDate", () => {
  beforeEach(() => {
    fakeBrowser.reset()
  })

  it("saves the first date and later ones", async () => {
    await saveLastViewedBlogDate(new Date("2026-11-10T00:00:00Z"))
    expect(await getLastViewedBlogDate()).toEqual(new Date("2026-11-10T00:00:00Z"))

    await saveLastViewedBlogDate(new Date("2026-11-20T00:00:00Z"))
    expect(await getLastViewedBlogDate()).toEqual(new Date("2026-11-20T00:00:00Z"))
  })

  it("never moves the date back", async () => {
    await saveLastViewedBlogDate(new Date("2026-11-20T00:00:00Z"))
    await saveLastViewedBlogDate(new Date("2026-11-10T00:00:00Z"))

    expect(await getLastViewedBlogDate()).toEqual(new Date("2026-11-20T00:00:00Z"))
  })
})
