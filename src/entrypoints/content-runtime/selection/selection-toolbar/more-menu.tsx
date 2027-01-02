import type { DragEndEvent } from "@dnd-kit/core"
import type { SelectionToolbarItem } from "@/utils/selection-toolbar-items"
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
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
  IconDotsVertical,
  IconEyeOff,
  IconGripVertical,
  IconLoader2,
  IconPin,
  IconPinnedFilled,
  IconPlayerStopFilled,
  IconPlus,
  IconVolume,
} from "@tabler/icons-react"
import { useAtomValue, useSetAtom } from "jotai"
import { use, useRef, useState } from "react"
import { addSitePattern, getThisPhoneLocation, HideView } from "@/components/hide-menu-items"
import { Icon } from "@/components/icon"
import { TranslateIcon } from "@/components/icons/translate-icon"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/base-ui/popover"
import { Separator } from "@/components/ui/base-ui/separator"
import { Switch } from "@/components/ui/base-ui/switch"
import { SelectionToolbarTooltip } from "@/components/ui/selection-popover/selection-tooltip"
import { configAtom, configFieldsAtomMap } from "@/utils/atoms/config"
import { controlVisibilityAtoms } from "@/utils/atoms/control-visibility"
import { SELECTION_CONTENT_OVERLAY_LAYERS } from "@/utils/constants/selection-overlay-layers"
import { i18n } from "@/utils/i18n"
import { ANNOTATION_ICON } from "@/utils/iconify/bundled-icons"
import { sendMessage } from "@/utils/message"
import { buildAddCustomActionOptionsRoute } from "@/utils/navigation"
import { ShadowWrapperContext } from "@/utils/react-shadow-host/create-shadow-host"
import {
  getSelectionToolbarItems,
  hasAddCustomActionRow,
  reorderSelectionToolbarItems,
  setSelectionToolbarItemPinned,
} from "@/utils/selection-toolbar-items"
import { isPhoneOrTabletBrowser } from "@/utils/side-panel"
import { cn } from "@/utils/styles/utils"
import { useAnnotation } from "../annotation/provider"
import { useSelectionSurface } from "../selection-surface"
import { hideSelectionToolbarUntilReloadAtom, isSelectionToolbarOpenAtom } from "./atoms"
import { DropEvent } from "./close-button"
import { useSelectionCustomActionPopover } from "./custom-action-button/context"
import { useSelectionSpeech } from "./speak-button"
import { useSelectionTranslationPopover } from "./translate-button/provider"

type SelectionSpeech = ReturnType<typeof useSelectionSpeech>

// The toolbar's "more" menu: every shown item, pinned or not, in the
// toolbar's order. A row runs its item; its pin puts the item's button on the
// toolbar or takes it off; its grip drags it to a new place in the order.
// Below the list, while custom actions are on, a row opens the options page's
// "add action" dialog, and a phone has what a computer keeps around the bar.
// The toolbar leaves the menu out when it would have no rows (see
// hasSelectionToolbarMoreMenu).
export function SelectionToolbarMoreMenu() {
  const shadowWrapper = use(ShadowWrapperContext)
  const config = useAtomValue(configAtom)
  const setSelectionToolbar = useSetAtom(configFieldsAtomMap.selectionToolbar)
  const [open, setOpen] = useState(false)
  const [isHiding, setIsHiding] = useState(false)
  // Opened by hover, the menu closes when the pointer leaves it. Once the
  // user works in it, it stays (a press elsewhere, Escape or the button close
  // it): a pin resizes the toolbar and can move the menu out from under the
  // pointer, and a drag can carry the pointer out.
  const engagedRef = useRef(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const { openToolbarTranslation } = useSelectionTranslationPopover()
  const { openToolbarCustomAction } = useSelectionCustomActionPopover()
  const speech = useSelectionSpeech()
  const items = getSelectionToolbarItems(config).filter((item) => item.shown)
  const label = i18n.t("action.moreActions")

  const changeOpen = (nextOpen: boolean) => {
    engagedRef.current = false
    setOpen(nextOpen)
    if (nextOpen) setIsHiding(false)
    // Keeps the toolbar up while the menu is open, like its close menu:
    // Firefox clears the page's selection when the menu takes focus.
    window.dispatchEvent(new CustomEvent(DropEvent, { detail: { open: nextOpen } }))
  }

  const runItem = (item: SelectionToolbarItem) => {
    changeOpen(false)
    // Opened where the item's own toolbar button would be, if not from the bottom of the screen.
    const anchor = triggerRef.current
    if (item.kind === "action") {
      openToolbarCustomAction(item.id, anchor)
    } else if (item.id === "translate") {
      openToolbarTranslation(anchor)
    } else {
      speech.toggle()
    }
  }

  const addCustomAction = () => {
    changeOpen(false)
    void sendMessage("openOptionsPage", { route: buildAddCustomActionOptionsRoute() })
  }

  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen, { reason }) => {
        if (!nextOpen && reason === "trigger-hover" && engagedRef.current) return
        changeOpen(nextOpen)
      }}
    >
      <PopoverTrigger
        ref={triggerRef}
        openOnHover
        delay={100}
        closeDelay={200}
        aria-label={label}
        render={
          <button
            type="button"
            className="flex h-7 shrink-0 cursor-pointer items-center justify-center px-1 hover:bg-muted data-popup-open:bg-muted"
          />
        }
      >
        <IconDotsVertical className="size-4" />
      </PopoverTrigger>
      <PopoverContent
        container={shadowWrapper ?? document.body}
        side="bottom"
        align="end"
        positionerClassName={SELECTION_CONTENT_OVERLAY_LAYERS.selectionOverlay}
        className="max-h-[min(22rem,calc(var(--available-height)/var(--touch-scale,1)))] w-56 touch-scale-125 gap-0 p-1"
        aria-label={label}
        onPointerDown={() => {
          engagedRef.current = true
        }}
        onKeyDown={() => {
          engagedRef.current = true
        }}
      >
        {isHiding ? (
          <HideToolbarView onBack={() => setIsHiding(false)} onHide={() => changeOpen(false)} />
        ) : (
          <>
            <MoreMenuItems
              items={items}
              speech={speech}
              onRun={runItem}
              onPinChange={(item, pinned) => {
                void setSelectionToolbar((current) =>
                  setSelectionToolbarItemPinned(current, item.id, pinned),
                )
              }}
              onReorder={(orderedIds) => {
                void setSelectionToolbar((current) =>
                  reorderSelectionToolbarItems(current, orderedIds),
                )
              }}
            />
            {hasAddCustomActionRow(config) && (
              <>
                {/* Edge to edge: the component's own horizontal width wins over a bare `w-auto`. */}
                {items.length > 0 && (
                  <Separator className="-mx-1 my-1 data-[orientation=horizontal]:w-auto" />
                )}
                {/* Its icon lines up with the rows' icons, past their grips. */}
                <button
                  type="button"
                  className="flex h-8 shrink-0 cursor-pointer items-center gap-2 rounded-md pr-1 pl-4.5 text-left text-muted-foreground hover:bg-secondary hover:text-foreground touch:pl-7"
                  onClick={addCustomAction}
                >
                  <IconPlus className="size-4 shrink-0" />
                  <span className="truncate">{i18n.t("action.addCustomAction")}</span>
                </button>
              </>
            )}
            {isPhoneOrTabletBrowser() && (
              <PhoneRows onDone={() => changeOpen(false)} onHide={() => setIsHiding(true)} />
            )}
          </>
        )}
      </PopoverContent>
    </Popover>
  )
}

/** What a computer has around the bar while the pointer is on it: annotation mode's switch, and the ×. */
function PhoneRows({ onDone, onHide }: { onDone: () => void; onHide: () => void }) {
  const { enabled, mode, setMode } = useAnnotation()
  // Not in a frame: the bar that ends the mode is at its bottom, which can be far off the screen.
  const hasModeSwitch = enabled && window.top === window
  const setIsSelectionToolbarOpen = useSetAtom(isSelectionToolbarOpenAtom)

  return (
    <>
      <Separator className="-mx-1 my-1 data-[orientation=horizontal]:w-auto" />
      {hasModeSwitch && (
        <label className="flex h-8 shrink-0 cursor-pointer items-center gap-2 rounded-md pr-2 pl-7 hover:bg-secondary">
          <Icon icon={ANNOTATION_ICON} className="size-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate">{i18n.t("annotation.modeLabel")}</span>
          <Switch
            size="sm"
            checked={mode}
            onCheckedChange={(checked) => {
              setMode(checked)
              if (!checked) return
              onDone()
              setIsSelectionToolbarOpen(false)
            }}
          />
        </label>
      )}
      <button
        type="button"
        className="flex h-8 shrink-0 cursor-pointer items-center gap-2 rounded-md pr-1.5 pl-7 text-left hover:bg-secondary"
        onClick={onHide}
      >
        <IconEyeOff className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate">
          {i18n.t("options.selectionToolbar.closeMenu.title")}
        </span>
        <IconChevronRight className="size-4 shrink-0 text-muted-foreground" />
      </button>
    </>
  )
}

function HideToolbarView({ onBack, onHide }: { onBack: () => void; onHide: () => void }) {
  const setVisibility = useSetAtom(controlVisibilityAtoms.selectionToolbar)
  const hideUntilReload = useSetAtom(hideSelectionToolbarUntilReloadAtom)
  // The side panel has no page to reload, nor a site of its own.
  const onPage = useSelectionSurface().kind === "page"

  return (
    <HideView
      title={i18n.t("options.selectionToolbar.closeMenu.title")}
      settingsLocation={getThisPhoneLocation()}
      onHideUntilReload={
        onPage
          ? () => {
              onHide()
              hideUntilReload()
            }
          : undefined
      }
      onHideOnSite={
        onPage
          ? (hostname) => {
              onHide()
              void setVisibility((current) => ({
                hiddenSites: addSitePattern(current.hiddenSites, hostname),
              }))
            }
          : undefined
      }
      onHideOnAllSites={() => {
        onHide()
        void setVisibility({ visible: false })
      }}
      onBack={onBack}
    />
  )
}

function MoreMenuItems({
  items,
  speech,
  onRun,
  onPinChange,
  onReorder,
}: {
  items: SelectionToolbarItem[]
  speech: SelectionSpeech
  onRun: (item: SelectionToolbarItem) => void
  onPinChange: (item: SelectionToolbarItem, pinned: boolean) => void
  onReorder: (orderedIds: string[]) => void
}) {
  const shadowWrapper = use(ShadowWrapperContext)
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )
  const ids = items.map((item) => item.id)

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return
    const from = ids.indexOf(String(active.id))
    const to = ids.indexOf(String(over.id))
    if (from === -1 || to === -1) return
    onReorder(arrayMove(ids, from, to))
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      modifiers={[restrictToVerticalAxis, restrictToFirstScrollableAncestor]}
      // Its screen reader text stays in the toolbar's own layer (a page's shadow root, the side
      // panel's layer), out of the text the toolbar acts on.
      accessibility={{ container: shadowWrapper ?? undefined }}
      onDragEnd={handleDragEnd}
    >
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        <ul className="min-h-0 touch-unscale overflow-y-auto select-none">
          {items.map((item) => (
            <MoreMenuRow
              key={item.id}
              item={item}
              speech={speech}
              onRun={onRun}
              onPinChange={onPinChange}
            />
          ))}
        </ul>
      </SortableContext>
    </DndContext>
  )
}

function MoreMenuRow({
  item,
  speech,
  onRun,
  onPinChange,
}: {
  item: SelectionToolbarItem
  speech: SelectionSpeech
  onRun: (item: SelectionToolbarItem) => void
  onPinChange: (item: SelectionToolbarItem, pinned: boolean) => void
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: item.id })
  const pinLabel = i18n.t(item.pinned ? "action.unpinFromToolbar" : "action.pinToToolbar")

  return (
    <li
      ref={setNodeRef}
      data-item-id={item.id}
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
        className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2 pr-1 text-left"
        onClick={() => onRun(item)}
      >
        <MoreMenuItemIcon item={item} speech={speech} />
        <span className="truncate">{getItemName(item, speech)}</span>
      </button>
      <SelectionToolbarTooltip
        content={pinLabel}
        render={
          <button
            type="button"
            aria-label={pinLabel}
            className={cn(
              "mr-0.5 flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-sm touch:mr-0 touch:size-8",
              item.pinned
                ? "text-accent hover:text-(--rf-accent-hover)"
                : "text-muted-foreground opacity-0 group-hover/row:opacity-100 hover:text-foreground focus-visible:opacity-100 touch:opacity-100",
            )}
            onClick={() => onPinChange(item, !item.pinned)}
          />
        }
      >
        {item.pinned ? <IconPinnedFilled className="size-4" /> : <IconPin className="size-4" />}
      </SelectionToolbarTooltip>
    </li>
  )
}

function getItemName(item: SelectionToolbarItem, speech: SelectionSpeech) {
  if (item.kind === "action") return item.action.name
  return item.id === "translate" ? i18n.t("action.translation") : speech.label
}

function MoreMenuItemIcon({
  item,
  speech,
}: {
  item: SelectionToolbarItem
  speech: SelectionSpeech
}) {
  const className = "size-4 shrink-0"
  if (item.kind === "action") {
    return <Icon icon={item.action.icon} className={className} />
  }
  if (item.id === "translate") {
    return <TranslateIcon className={className} />
  }
  if (speech.isFetching) {
    return <IconLoader2 className={cn(className, "animate-spin")} />
  }
  if (speech.isPlaying) {
    return <IconPlayerStopFilled className={className} />
  }
  return <IconVolume className={className} />
}
