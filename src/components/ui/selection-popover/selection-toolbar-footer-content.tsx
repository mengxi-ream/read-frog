import type { SelectionFollowUp } from "./follow-up"
import type { ProviderSelectorOption } from "@/utils/providers/provider-display"
import { IconAspectRatio, IconRefresh } from "@tabler/icons-react"
import { useCallback } from "react"
import ProviderSelector from "@/components/llm-providers/provider-selector"
import { buttonVariants } from "@/components/ui/base-ui/button"
import { Field, FieldContent, FieldGroup, FieldTitle } from "@/components/ui/base-ui/field"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/base-ui/popover"
import {
  SelectionPopover,
  useSelectionPopoverOverlayProps,
} from "@/components/ui/selection-popover"
import { i18n } from "@/utils/i18n"
import { cn } from "@/utils/styles/utils"
import { SelectionFollowUpFooter } from "./follow-up"
import { SELECTION_TOOLBAR_FOOTER_COMPACT_CLASSES } from "./selection-toolbar-footer-compact"
import { SelectionPopoverTooltip, useSelectionTooltipState } from "./selection-tooltip"

function PreviewField({
  field,
  label,
  value,
}: {
  field: "title" | "paragraphs"
  label: string
  value: string | null | undefined
}) {
  const displayValue = value?.trim() ? value : "—"

  return (
    <Field>
      <FieldContent>
        <FieldTitle>{label}</FieldTitle>
        <div
          dir="auto"
          data-slot="selection-toolbar-footer-preview-value"
          data-field={field}
          className="max-h-36 overflow-y-auto rounded-md border bg-muted/40 px-2 py-1 text-sm [overflow-wrap:anywhere] break-words whitespace-pre-wrap text-muted-foreground"
        >
          {displayValue}
        </div>
      </FieldContent>
    </Field>
  )
}

export function ContextDetailsButton({
  className,
  paragraphsText,
  titleText,
}: {
  className?: string
  paragraphsText: string | null | undefined
  titleText: string | null | undefined
}) {
  const popoverOverlay = useSelectionPopoverOverlayProps()
  const buttonLabel = i18n.t("action.viewContextDetails")
  const {
    handlePress,
    onOpenChange: handleTooltipOpenChange,
    open: tooltipOpen,
  } = useSelectionTooltipState()

  const handleClick = useCallback(() => {
    handlePress()
  }, [handlePress])

  return (
    <Popover>
      <SelectionPopoverTooltip
        content={buttonLabel}
        open={tooltipOpen}
        onOpenChange={handleTooltipOpenChange}
        render={
          <PopoverTrigger
            render={
              <button
                type="button"
                className={cn(
                  buttonVariants({ variant: "ghost-secondary", size: "icon-sm" }),
                  className,
                )}
                onClick={handleClick}
                aria-label={buttonLabel}
                title={buttonLabel}
              />
            }
          />
        }
      >
        <IconAspectRatio />
      </SelectionPopoverTooltip>
      <PopoverContent
        container={popoverOverlay.container}
        positionerClassName={popoverOverlay.positionerClassName}
        side="top"
        align="end"
        className="w-80 max-w-[calc(100vw-2rem)] p-3"
      >
        <FieldGroup className="gap-3">
          <PreviewField
            field="title"
            label={i18n.t("action.contextDetailsTitleLabel")}
            value={titleText}
          />
          <PreviewField
            field="paragraphs"
            label={i18n.t("action.contextDetailsParagraphsLabel")}
            value={paragraphsText}
          />
        </FieldGroup>
      </PopoverContent>
    </Popover>
  )
}

export function RegenerateButton({
  className,
  onRegenerate,
}: {
  className?: string
  onRegenerate: () => void
}) {
  const {
    handlePress,
    onOpenChange: handleTooltipOpenChange,
    open: tooltipOpen,
  } = useSelectionTooltipState()

  const handleClick = useCallback(() => {
    handlePress()
    onRegenerate()
  }, [handlePress, onRegenerate])

  return (
    <SelectionPopoverTooltip
      content={i18n.t("action.regenerate")}
      open={tooltipOpen}
      onOpenChange={handleTooltipOpenChange}
      render={
        <button
          type="button"
          className={cn(buttonVariants({ variant: "ghost-secondary", size: "icon-sm" }), className)}
          onClick={handleClick}
          aria-label={i18n.t("action.regenerate")}
          title={i18n.t("action.regenerate")}
        />
      }
    >
      <IconRefresh />
    </SelectionPopoverTooltip>
  )
}

/** The provider picker that sits on the left of a selection card's footer. */
export function SelectionToolbarProviderSelect({
  onChange,
  providers,
  value,
}: {
  onChange: (id: string) => void
  providers: ProviderSelectorOption[]
  value: string
}) {
  const popoverOverlay = useSelectionPopoverOverlayProps()

  return (
    <ProviderSelector
      providers={providers}
      value={value}
      onChange={onChange}
      className="max-w-full"
      triggerNameClassName={SELECTION_TOOLBAR_FOOTER_COMPACT_CLASSES.label}
      triggerSize="sm"
      selectContentProps={popoverOverlay}
    />
  )
}

/**
 * A selection card's footer: `start` on the left (the host's, such as a
 * provider picker), then `children`, the context details and regenerate.
 * With `followUp`, Ask follow-up takes the left in place of `start`.
 */
export function SelectionToolbarFooterContent({
  children,
  className,
  followUp,
  paragraphsText,
  onRegenerate,
  regenerateClassName,
  start,
  titleText,
}: {
  children?: React.ReactNode
  className?: string
  followUp?: SelectionFollowUp
  paragraphsText: string | null | undefined
  onRegenerate: () => void
  regenerateClassName?: string
  start?: React.ReactNode
  titleText: string | null | undefined
}) {
  const footerClassName = cn(
    // Only extra controls crowd the row: the provider and the two icon
    // buttons alone fit a 320px popover in every locale.
    children && "@container/footer",
    "justify-between gap-3 border-t",
    className,
  )
  const actions = (
    <>
      {children}
      <ContextDetailsButton titleText={titleText} paragraphsText={paragraphsText} />
      <RegenerateButton className={regenerateClassName} onRegenerate={onRegenerate} />
    </>
  )

  if (followUp) {
    return (
      <SelectionFollowUpFooter
        key={followUp.sessionKey}
        followUp={followUp}
        className={footerClassName}
        actions={actions}
      />
    )
  }

  return (
    <SelectionPopover.Footer className={footerClassName}>
      <div className="max-w-52 min-w-0 flex-1">{start}</div>
      <div className="flex min-w-0 items-center gap-1">{actions}</div>
    </SelectionPopover.Footer>
  )
}
