import type { Plan } from "../controller"
import type { ImageTranslationKind } from "@/utils/image-translation/contract"
import { IconBrush } from "@tabler/icons-react"
import { PlanBadge } from "@/components/badges/plan-badge"
import { TranslateIcon } from "@/components/icons/translate-icon"
import { i18n } from "@/utils/i18n"
import { ImageTranslationKindSchema } from "@/utils/image-translation/contract"

export const KINDS = ImageTranslationKindSchema.options

export function kindName(kind: ImageTranslationKind): string {
  return i18n.t(`imageTranslation.kind.${kind}.name`)
}

export function KindIcon({ kind, className }: { kind: ImageTranslationKind; className?: string }) {
  return kind === "standard" ? (
    <TranslateIcon className={className} />
  ) : (
    <IconBrush className={className} />
  )
}

/** On the kind a Pro account has to upgrade for. Free hears of plans once it asks for one. */
export function KindPlanMark({
  kind,
  plan,
}: {
  kind: ImageTranslationKind
  plan: Plan | null | undefined
}) {
  return kind === "advanced" && plan === "pro" ? <PlanBadge plan="ultra" size="sm" /> : null
}

/** What a kind does, and what it is good for. */
export function KindExplanation({ kind }: { kind: ImageTranslationKind }) {
  return (
    <span className="text-xs leading-4 text-muted-foreground">
      {i18n.t(`imageTranslation.kind.${kind}.does`)}
      <br />
      {i18n.t(`imageTranslation.kind.${kind}.suits`)}
    </span>
  )
}
