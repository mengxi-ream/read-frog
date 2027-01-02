import type { DragEndEvent, KeyboardSensorOptions, SensorProps } from "@dnd-kit/core"
import type { ComponentType, RefObject } from "react"
import type { FloatingButtonToolView } from "./use-floating-button-tools"
import type {
  FloatingButtonClickAction,
  FloatingButtonSide,
  FloatingButtonToolId,
} from "@/types/config/floating-button"
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useDndContext,
  useSensor,
  useSensors,
} from "@dnd-kit/core"
import { restrictToFirstScrollableAncestor, restrictToVerticalAxis } from "@dnd-kit/modifiers"
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import {
  IconChevronRight,
  IconEyeOff,
  IconGripVertical,
  IconLayoutGrid,
  IconLock,
  IconPin,
  IconPinnedFilled,
  IconSettings,
} from "@tabler/icons-react"
import { useAtom, useAtomValue, useSetAtom } from "jotai"
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react"
import { browser } from "#imports"
import readFrogLogo from "@/assets/icons/read-frog.png?url&no-inline"
import { addSitePattern, getThisPhoneLocation, HideView } from "@/components/hide-menu-items"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/base-ui/popover"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/base-ui/select"
import { Separator } from "@/components/ui/base-ui/separator"
import { Switch } from "@/components/ui/base-ui/switch"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/base-ui/tooltip"
import { configAtom, configFieldsAtomMap } from "@/utils/atoms/config"
import { controlVisibilityAtoms } from "@/utils/atoms/control-visibility"
import {
  reorderFloatingButtonTools,
  setFloatingButtonToolPinned,
} from "@/utils/floating-button-tools"
import { i18n } from "@/utils/i18n"
import { isPhoneOrTabletBrowser, isSidePanelEnabled } from "@/utils/side-panel"
import { cn } from "@/utils/styles/utils"
import { isFloatingButtonHiddenUntilReloadAtom } from "../../atoms"
import { shadowWrapper } from "../../main"
import { FloatingButtonTooltip } from "./components/floating-button-tooltip"
import { getHiddenButtonClassName } from "./components/hidden-button"

const readFrogLogoUrl = new URL(readFrogLogo, browser.runtime.getURL("/")).href

export const OVERLAY_Z_INDEX_CLASS_NAME = "z-2147483647"

/** On a narrow phone a panel lies over the column rather than off the other side of the screen. */
export const PHONE_COLLISION_AVOIDANCE = {
  side: "shift",
  align: "shift",
  fallbackAxisSide: "none",
} as const

/**
 * The button above the frog that opens the Toolkit panel: every tool but the one
 * a click on the frog already does, run from its row, with a pin (on the pages
 * its button may show on) that puts it above the frog or takes it off, a grip
 * that moves it up or down there. Below them, the lock, spelled out, what a click
 * on the frog does, and on a phone the settings and hiding the button: a computer
 * has those and the lock by the frog.
 */
export function ToolkitButton({
  side,
  expanded,
  className,
  open,
  onOpenChange,
  panelAnchor,
  tools,
  onOpenSettings,
}: {
  side: FloatingButtonSide
  expanded: boolean
  className?: string
  open: boolean
  onOpenChange: (open: boolean) => void
  /**
   * What the panel lines up with. Its top must not move as tools are pinned
   * above the frog, or a pin would slide away from under the pointer.
   */
  panelAnchor: RefObject<HTMLElement | null>
  tools: FloatingButtonToolView[]
  onOpenSettings: () => void
}) {
  const isPhone = isPhoneOrTabletBrowser()
  const [tooltipOpen, setTooltipOpen] = useState(false)
  const label = i18n.t("options.floatingButton.toolkit.title")

  // The panel closes with its button, whatever takes the button away: the
  // floating button hidden from the popup or the options page, a drag. Its
  // open state lives above, and would otherwise keep the column out, or open
  // the panel again when the button comes back.
  const closeWithButton = useEffectEvent(() => onOpenChange(false))
  useEffect(() => () => closeWithButton(), [])

  // While a row is dragged, no click or key closes the panel, and Escape goes
  // on to the drag, which it cancels.
  const isDraggingRowRef = useRef(false)

  return (
    <Popover
      open={open}
      // A finger that closes it by tapping beside it doesn't also press the link there.
      modal={isPhone}
      onOpenChange={(nextOpen, details) => {
        if (!nextOpen && isDraggingRowRef.current) {
          details.cancel()
          if (details.reason === "escape-key") details.allowPropagation()
          return
        }
        onOpenChange(nextOpen)
      }}
    >
      <FloatingButtonTooltip
        content={label}
        side={side}
        // Focus comes back to the button when the panel closes, so its label
        // would otherwise stay on screen after the button tucks into the edge.
        open={tooltipOpen && !open && expanded}
        onOpenChange={setTooltipOpen}
        render={
          <PopoverTrigger
            render={
              <button
                type="button"
                aria-label={label}
                className={getHiddenButtonClassName({
                  side,
                  expanded,
                  className: cn(
                    "data-popup-open:bg-neutral-100 dark:data-popup-open:bg-neutral-800",
                    className,
                  ),
                })}
              />
            }
          />
        }
      >
        <IconLayoutGrid className="size-5" />
      </FloatingButtonTooltip>
      <PopoverContent
        container={shadowWrapper ?? document.body}
        anchor={panelAnchor}
        side={side === "right" ? "left" : "right"}
        align="start"
        // Where the panel doesn't fit below the column's top, it moves up to
        // fit, rather than lining up with the column's bottom, which moves
        // down with every tool pinned.
        collisionAvoidance={isPhone ? PHONE_COLLISION_AVOIDANCE : { align: "shift" }}
        sideOffset={8}
        positionerClassName={OVERLAY_Z_INDEX_CLASS_NAME}
        className="max-h-[min(28rem,calc(var(--available-height)/var(--touch-scale,1)))] w-64 touch-scale-125 gap-0 p-1"
        aria-label={label}
      >
        <ToolkitPanel
          tools={tools}
          onRun={(tool) => {
            if (isDraggingRowRef.current) return
            onOpenChange(false)
            tool.run()
          }}
          onDraggingChange={(dragging) => {
            isDraggingRowRef.current = dragging
          }}
          onOpenSettings={() => {
            onOpenChange(false)
            onOpenSettings()
          }}
        />
      </PopoverContent>
    </Popover>
  )
}

function ToolkitPanel({
  tools,
  onRun,
  onDraggingChange,
  onOpenSettings,
}: {
  tools: FloatingButtonToolView[]
  onRun: (tool: FloatingButtonToolView) => void
  onDraggingChange: (dragging: boolean) => void
  onOpenSettings: () => void
}) {
  const [floatingButton, setFloatingButton] = useAtom(configFieldsAtomMap.floatingButton)
  const [isHiding, setIsHiding] = useState(false)

  if (isHiding) return <HideFloatingButtonView onBack={() => setIsHiding(false)} />

  /** On a phone the rows under the tools line up with their icons, past their grips. */
  const hasGrips = tools.length > 0

  return (
    <>
      <div className="flex h-8 shrink-0 items-center px-2 text-[13px] font-medium">
        {i18n.t("options.floatingButton.toolkit.title")}
      </div>
      <PanelSeparator />
      {hasGrips && (
        <>
          <ToolRows
            tools={tools}
            onRun={onRun}
            onDraggingChange={onDraggingChange}
            onPinChange={(tool, pinned) => {
              void setFloatingButton(setFloatingButtonToolPinned(floatingButton, tool.id, pinned))
            }}
            onReorder={(orderedIds) => {
              void setFloatingButton(reorderFloatingButtonTools(floatingButton, orderedIds))
            }}
          />
          <PanelSeparator />
        </>
      )}
      <label
        className={cn(
          "flex shrink-0 cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 hover:bg-secondary",
          hasGrips && "touch:pl-7",
        )}
      >
        <IconLock className="mt-px size-4 shrink-0 text-muted-foreground" />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-[13px] leading-4">
            {i18n.t("options.floatingButton.toolkit.keepOnScreen.title")}
          </span>
          <span className="text-sm leading-4 text-muted-foreground">
            {i18n.t("options.floatingButton.toolkit.keepOnScreen.description")}
          </span>
        </span>
        <Switch
          size="sm"
          className="mt-0.5"
          checked={floatingButton.locked}
          onCheckedChange={(locked) => {
            void setFloatingButton({ ...floatingButton, locked })
          }}
        />
      </label>
      <FrogClickRow className={cn(hasGrips && "touch:pl-7")} />
      {/* On a computer, the gear and the × that come out by the frog under the pointer. */}
      {isPhoneOrTabletBrowser() && (
        <>
          <PhoneRow
            className={cn(hasGrips && "pl-7")}
            Icon={IconSettings}
            label={i18n.t("options.floatingButton.tooltips.settings")}
            onClick={onOpenSettings}
          />
          <PhoneRow
            className={cn(hasGrips && "pl-7")}
            Icon={IconEyeOff}
            label={i18n.t("options.floatingButton.closeMenu.title")}
            onClick={() => setIsHiding(true)}
          />
        </>
      )}
    </>
  )
}

function PhoneRow({
  className,
  Icon,
  label,
  onClick,
}: {
  className?: string
  Icon: ComponentType<{ className?: string }>
  label: string
  onClick: () => void
}) {
  return (
    <button
      type="button"
      className={cn(
        "flex h-8 w-full shrink-0 cursor-pointer items-center gap-2 rounded-md pr-1.5 pl-2 text-left text-[13px] hover:bg-secondary",
        className,
      )}
      onClick={onClick}
    >
      <Icon className="size-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <IconChevronRight className="size-4 shrink-0 text-muted-foreground" />
    </button>
  )
}

function HideFloatingButtonView({ onBack }: { onBack: () => void }) {
  const setVisibility = useSetAtom(controlVisibilityAtoms.floatingButton)
  const setHiddenUntilReload = useSetAtom(isFloatingButtonHiddenUntilReloadAtom)

  return (
    <HideView
      title={i18n.t("options.floatingButton.closeMenu.title")}
      settingsLocation={getThisPhoneLocation()}
      onHideUntilReload={() => setHiddenUntilReload(true)}
      onHideOnSite={(hostname) => {
        void setVisibility((current) => ({
          hiddenSites: addSitePattern(current.hiddenSites, hostname),
        }))
      }}
      onHideOnAllSites={() => {
        void setVisibility({ visible: false })
      }}
      onBack={onBack}
    />
  )
}

/**
 * What a click on the frog does: the options page's click action. Left out
 * where the frog can only translate, as with the side panel off.
 */
function FrogClickRow({ className }: { className?: string }) {
  const config = useAtomValue(configAtom)
  const [floatingButton, setFloatingButton] = useAtom(configFieldsAtomMap.floatingButton)
  if (!isSidePanelEnabled(config)) return null

  const title = i18n.t("options.floatingButton.toolkit.frogClick.title")
  const actions = [
    { value: "translate", label: i18n.t("options.floatingButton.toolkit.frogClick.translate") },
    { value: "panel", label: i18n.t("options.floatingButton.toolkit.frogClick.panel") },
  ] satisfies Array<{ value: FloatingButtonClickAction; label: string }>

  return (
    // Wraps where the words run long: the choice moves under the title rather
    // than either being cut off.
    <div
      className={cn(
        "flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 rounded-md py-1 pr-1 pl-2",
        className,
      )}
    >
      <span className="flex items-center gap-2 text-[13px] whitespace-nowrap">
        <img src={readFrogLogoUrl} alt="" className="size-4 shrink-0 rounded-full" />
        {title}
      </span>
      <Select
        items={actions}
        value={floatingButton.clickAction}
        onValueChange={(clickAction) => {
          if (clickAction !== "panel" && clickAction !== "translate") return
          void setFloatingButton({ ...floatingButton, clickAction })
        }}
      >
        <SelectTrigger size="sm" aria-label={title} className="ml-auto text-[13px]">
          <SelectValue />
        </SelectTrigger>
        <SelectContent
          container={shadowWrapper ?? document.body}
          positionerClassName={OVERLAY_Z_INDEX_CLASS_NAME}
          align="end"
        >
          <SelectGroup>
            {actions.map((action) => (
              <SelectItem key={action.value} value={action.value}>
                {action.label}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    </div>
  )
}

/** Edge to edge: the component's own horizontal width wins over a bare `w-auto`. */
function PanelSeparator() {
  return <Separator className="-mx-1 my-1 shrink-0 data-[orientation=horizontal]:w-auto" />
}

interface EndableKeyboardSensorOptions extends KeyboardSensorOptions {
  onStart: (drag: EndableKeyboardSensor) => void
}

/**
 * dnd-kit's keyboard drag listens on the document until a key ends it, so if
 * the rows go first it keeps taking the page's arrow keys, and saves a stale
 * order on the next Space or Enter. This one can also be ended from outside.
 */
class EndableKeyboardSensor extends KeyboardSensor {
  constructor(props: SensorProps<EndableKeyboardSensorOptions>) {
    super(props)
    props.options.onStart(this)
  }

  /** Ends the drag as Escape does, with no key event that the page would get too. */
  cancel() {
    // Private in dnd-kit's types, not in its code.
    const internals = this as unknown as { handleCancel: (event: Event) => void }
    internals.handleCancel(new Event("cancel"))
  }
}

function ToolRows({
  tools,
  onRun,
  onDraggingChange,
  onPinChange,
  onReorder,
}: {
  tools: FloatingButtonToolView[]
  onRun: (tool: FloatingButtonToolView) => void
  onDraggingChange: (dragging: boolean) => void
  onPinChange: (tool: FloatingButtonToolView, pinned: boolean) => void
  onReorder: (orderedIds: FloatingButtonToolId[]) => void
}) {
  const keyboardDragRef = useRef<EndableKeyboardSensor | null>(null)
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(EndableKeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
      onStart: (drag) => {
        keyboardDragRef.current = drag
      },
    }),
  )
  const ids = tools.map((tool) => tool.id)

  const forgetKeyboardDrag = () => {
    keyboardDragRef.current = null
  }

  // The rows can still go in the middle of a drag, without the panel having a
  // say: the frog dragged, the floating button hidden from the popup.
  const cancelKeyboardDragOnUnmount = useEffectEvent(() => keyboardDragRef.current?.cancel())
  useEffect(() => () => cancelKeyboardDragOnUnmount(), [])

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    forgetKeyboardDrag()
    if (!over || active.id === over.id) return
    const from = ids.indexOf(active.id as FloatingButtonToolId)
    const to = ids.indexOf(over.id as FloatingButtonToolId)
    if (from === -1 || to === -1) return
    onReorder(arrayMove(ids, from, to))
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      modifiers={[restrictToVerticalAxis, restrictToFirstScrollableAncestor]}
      // Its screen reader text stays in the extension's shadow root, off the page.
      accessibility={{ container: shadowWrapper ?? undefined }}
      onDragEnd={handleDragEnd}
      onDragCancel={forgetKeyboardDrag}
    >
      <RowDragReporter onDraggingChange={onDraggingChange} />
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        <ul className="min-h-0 touch-unscale overflow-y-auto select-none">
          {tools.map((tool) => (
            <ToolRow key={tool.id} tool={tool} onRun={onRun} onPinChange={onPinChange} />
          ))}
        </ul>
      </SortableContext>
    </DndContext>
  )
}

/**
 * Says whether a row is dragged as dnd-kit last rendered it. Its onDragStart
 * can't: a flick of a grip ends the drag before the drag is rendered, and then
 * dnd-kit calls neither onDragEnd nor onDragCancel.
 */
function RowDragReporter({ onDraggingChange }: { onDraggingChange: (dragging: boolean) => void }) {
  const isDragging = useDndContext().active !== null
  const report = useEffectEvent(onDraggingChange)
  // A layout effect, so that an event right after the render sees it.
  useLayoutEffect(() => {
    report(isDragging)
    return () => report(false)
  }, [isDragging])
  return null
}

function ToolRow({
  tool,
  onRun,
  onPinChange,
}: {
  tool: FloatingButtonToolView
  onRun: (tool: FloatingButtonToolView) => void
  onPinChange: (tool: FloatingButtonToolView, pinned: boolean) => void
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: tool.id })
  const pinLabel = i18n.t(
    tool.pinned ? "options.floatingButton.toolkit.unpin" : "options.floatingButton.toolkit.pin",
  )

  return (
    <li
      ref={setNodeRef}
      data-tool-id={tool.id}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn(
        "group/row relative flex h-[calc(--spacing(8)*var(--touch-scale,1))] items-center rounded-md *:touch-rescale hover:bg-secondary",
        isDragging && "z-10 bg-secondary shadow-sm",
      )}
    >
      <button
        ref={setActivatorNodeRef}
        type="button"
        aria-label={i18n.t("action.dragToReorder")}
        className="flex h-full shrink-0 cursor-grab touch-none items-center px-0.5 text-muted-foreground/50 hover:text-muted-foreground active:cursor-grabbing touch:w-7 touch:justify-center"
        {...attributes}
        {...listeners}
      >
        <IconGripVertical className="size-3.5" />
      </button>
      <button
        type="button"
        className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2 pr-1 text-left text-[13px]"
        onClick={() => onRun(tool)}
      >
        <tool.Icon className="size-4 shrink-0" />
        <span className="truncate">{tool.name}</span>
      </button>
      {tool.comesOut && (
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                aria-label={pinLabel}
                className={cn(
                  "mr-0.5 flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-sm touch:mr-0 touch:size-8",
                  tool.pinned
                    ? "text-accent hover:text-(--rf-accent-hover)"
                    : "text-muted-foreground opacity-0 group-hover/row:opacity-100 hover:text-foreground focus-visible:opacity-100 touch:opacity-100",
                )}
                onClick={() => onPinChange(tool, !tool.pinned)}
              />
            }
          >
            {tool.pinned ? <IconPinnedFilled className="size-4" /> : <IconPin className="size-4" />}
          </TooltipTrigger>
          <TooltipContent
            container={shadowWrapper ?? document.body}
            className="pointer-events-none whitespace-nowrap"
            positionerClassName={cn("pointer-events-none", OVERLAY_Z_INDEX_CLASS_NAME)}
          >
            {pinLabel}
          </TooltipContent>
        </Tooltip>
      )}
    </li>
  )
}
