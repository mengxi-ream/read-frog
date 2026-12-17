import type { Plan } from "@/components/badges/plan-badge"

/**
 * What turning AI Smart Context on tells the user, beside its switch: why it may not work.
 *
 * - `upgrade`: not a member (a guest, or a free account). Shown whatever providers the
 *   features use, as MengXi decided: the switch is sold with the plan.
 * - `noLlm`: a member, with some of the features it changes running on no LLM; they are named.
 * - `null`: nothing to say.
 */
export type SmartContextNotice<K extends string = string> =
  | { kind: "upgrade" }
  | { kind: "noLlm"; featureKeys: readonly K[] }
  | null

/**
 * Whether the account is a member, from the signed-in user and their plan: `undefined` while
 * either is unknown (loading, or the plan lookup failed).
 */
export function isMemberPlan({
  signedIn,
  plan,
}: {
  signedIn: boolean | undefined
  plan: Plan | null | undefined
}): boolean | undefined {
  if (signedIn === false) return false
  if (signedIn === undefined || plan === undefined || plan === null) return undefined
  return plan !== "free"
}

/**
 * A member whose membership is unknown is asked about the features, as one would be: a plan
 * that does not fund Built-in AI shows there too, through the account's Built-in AI status.
 */
export function getSmartContextNotice<K extends string>({
  member,
  statuses,
}: {
  member: boolean | undefined
  statuses: readonly { featureKey: K; hasLLMProvider: boolean }[]
}): SmartContextNotice<K> {
  if (member === false) return { kind: "upgrade" }
  const featureKeys = statuses
    .filter((status) => !status.hasLLMProvider)
    .map((status) => status.featureKey)
  return featureKeys.length > 0 ? { kind: "noLlm", featureKeys } : null
}
