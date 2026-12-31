/**
 * The site a host belongs to, by its name: "manga.example" for "img.manga.example". A name of
 * up to three letters before a country's two is taken for a part of the ending, as in "co.jp":
 * where it isn't, two hosts of one site count as two sites. No other ending that sites share is
 * known, such as "github.io": those sites count as one.
 */
export function siteOf(host: string): string {
  const labels = host.split(".")
  if (/^[\d.]+$|:/.test(host) || labels.length < 3) return host
  const [second, top] = labels.slice(-2) as [string, string]
  return labels.slice(top.length === 2 && second.length <= 3 ? -3 : -2).join(".")
}
