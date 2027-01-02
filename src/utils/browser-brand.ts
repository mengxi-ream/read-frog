interface NavigatorUaData {
  platform?: string
  brands?: ReadonlyArray<{ brand: string }>
}

/** The made-up brand browsers put in the list, however it is punctuated ("Not/A)Brand"). */
const PLACEHOLDER_BRAND = /^\W*not\W*a\W*brand\W*$/i

/**
 * What an Android browser calls itself, such as "Microsoft Edge", for telling apart the ones whose
 * user agent only says Chrome. The names alone, without their versions. Undefined elsewhere, and
 * in browsers that don't say (Firefox).
 */
export function readAndroidBrowserBrand(): string | undefined {
  const uaData = (globalThis.navigator as { userAgentData?: NavigatorUaData } | undefined)
    ?.userAgentData
  if (uaData?.platform !== "Android") return undefined
  const brands = (uaData.brands ?? [])
    .map(({ brand }) => brand)
    .filter((brand) => !PLACEHOLDER_BRAND.test(brand.replaceAll("_", " ")))
  const own = brands.filter((brand) => brand !== "Chromium")
  return (own.length > 0 ? own : brands).toSorted().join(", ") || undefined
}
