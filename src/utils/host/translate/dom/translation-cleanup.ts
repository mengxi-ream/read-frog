import type {
  TextSplitRecord,
  TranslationOnlyAnchorState,
  TranslationOnlySwapAttributeItem,
  TranslationOnlySwapRecord,
  VirtualParagraphGroup,
} from "../core/translation-state"
import {
  CONTENT_WRAPPER_CLASS,
  REACT_SHADOW_HOST_CLASS,
  SPINNER_CLASS,
  TRANSLATION_MODE_ATTRIBUTE,
  TRANSLATION_ONLY_ATTRIBUTE,
  VIRTUAL_PARAGRAPH_ATTRIBUTE,
} from "../../../constants/dom-labels"
import { removeReactShadowHost } from "../../../react-shadow-host/create-shadow-host"
import { isHTMLElement, isTextNode, isTranslatedWrapperNode } from "../../dom/filter"
import { deepQueryAllSelector, deepQueryTopLevelSelector } from "../../dom/find"
import { restoreLatexmlTextBoxes } from "../../dom/latexml-text-box"
import {
  dropTranslationOnlySwapRecords,
  getBilingualTranslationStateForWrapper,
  getPendingBilingualTranslationStates,
  getPendingVirtualParagraphGroups,
  getTranslationOnlyAnchorState,
  getTranslationOnlyOriginals,
  getVirtualParagraphGroupForSource,
  getVirtualParagraphGroupForWrapper,
  holdsSwappedText,
  isOwnTranslationOnlyWrapper,
  isTranslationOnlySwapRecordDead,
  markExtensionDrivenCharacterData,
  markExtensionDrivenNodeRemoval,
  refreshTranslationOnlySwapRecordExpectedText,
  swapRecordIntersectsNodes,
  takeTranslationOnlyOriginals,
  unregisterBilingualTranslationState,
  unregisterTranslationOnlyAnchorState,
  unregisterVirtualParagraphGroup,
  unregisterVirtualParagraphWrapper,
} from "../core/translation-state"
import { cancelSpinnerAnimation } from "../ui/spinner"

export function removeShadowHostInTranslatedWrapper(wrapper: HTMLElement): void {
  // Remove React shadow hosts (for error components)
  const translationShadowHost = wrapper.querySelector(`.${REACT_SHADOW_HOST_CLASS}`)
  if (translationShadowHost && isHTMLElement(translationShadowHost)) {
    removeReactShadowHost(translationShadowHost)
  }

  // Remove lightweight spinners; cancel their infinite animation first so the
  // detached node is not rooted by the renderer (#1831).
  const spinner = wrapper.querySelector(`.${SPINNER_CLASS}`)
  if (spinner && isHTMLElement(spinner)) {
    cancelSpinnerAnimation(spinner)
    spinner.remove()
  }
}

function restoreTextSplit(record: TextSplitRecord): boolean {
  const {
    source,
    parent,
    originalValue,
    createdTails,
    sourceValueAfterSplit,
    tailValuesAfterSplit,
  } = record
  const isUnchangedTail = (tail: Text, index: number) => tail.data === tailValuesAfterSplit[index]

  if (!source.isConnected || source.parentNode !== parent) {
    // The host replaced or moved the original Text node, so the split can never
    // be rejoined. Tails still connected with their post-split values are stale
    // fragments of content the replacement already owns; leaving them would
    // duplicate the old tail text next to the host's new content (#1831).
    createdTails.forEach((tail, index) => {
      if (tail.isConnected && isUnchangedTail(tail, index)) tail.remove()
    })
    return false
  }

  let previous: Text = source
  for (const tail of createdTails) {
    if (!tail.isConnected || tail.parentNode !== parent || previous.nextSibling !== tail) {
      // The site inserted its own nodes between the fragments. The tails are
      // real halves of live host content there, and removing them would delete
      // host text (#249) — leave the split in place.
      return false
    }
    previous = tail
  }

  const currentValue = [source, ...createdTails].map((node) => node.data).join("")
  if (currentValue === originalValue) {
    source.data = originalValue
    createdTails.forEach((tail) => tail.remove())
    return true
  }

  const tailsAreUnchanged = createdTails.every(isUnchangedTail)
  if (tailsAreUnchanged && source.data !== sourceValueAfterSplit) {
    // Frameworks such as React rewrite their original Text node with the
    // complete new value while leaving splitText-created tails behind. With
    // the chain intact and every tail still holding its post-split value, the
    // tails are proven duplicates; keep the host value and remove only the
    // fragments Read Frog created.
    createdTails.forEach((tail) => tail.remove())
    return true
  }

  return false
}

export function disposeVirtualParagraphGroup(group: VirtualParagraphGroup): {
  restored: number
  skipped: number
} {
  if (group.status !== "active") return { restored: 0, skipped: 0 }

  group.status = "disposing"
  unregisterVirtualParagraphGroup(group)

  for (const wrapper of group.wrappers) {
    removeShadowHostInTranslatedWrapper(wrapper)
    markExtensionDrivenNodeRemoval(wrapper)
    wrapper.remove()
  }
  group.wrappers.clear()
  group.wrapperPlacements.clear()

  let restored = 0
  for (const record of group.splitRecords) {
    if (restoreTextSplit(record)) restored += 1
  }

  group.status = "disposed"
  return { restored, skipped: group.splitRecords.length - restored }
}

export function removeVirtualParagraphGroupForSource(source: HTMLElement): boolean {
  const group = getVirtualParagraphGroupForSource(source)
  if (!group) return false
  disposeVirtualParagraphGroup(group)
  return true
}

export function removeOrphanVirtualParagraphWrappers(source: HTMLElement): boolean {
  const orphanWrappers = [
    ...source.querySelectorAll<HTMLElement>(`[${VIRTUAL_PARAGRAPH_ATTRIBUTE}]`),
  ].filter((wrapper) => !getVirtualParagraphGroupForWrapper(wrapper))

  orphanWrappers.forEach((wrapper) => {
    removeShadowHostInTranslatedWrapper(wrapper)
    markExtensionDrivenNodeRemoval(wrapper)
    wrapper.remove()
  })
  return orphanWrappers.length > 0
}

export function dropVirtualParagraphWrapper(
  group: VirtualParagraphGroup,
  wrapper: HTMLElement,
): void {
  if (group.status !== "active" || !group.wrappers.has(wrapper)) return
  removeShadowHostInTranslatedWrapper(wrapper)
  unregisterVirtualParagraphWrapper(group, wrapper)
  markExtensionDrivenNodeRemoval(wrapper)
  wrapper.remove()
  if (group.wrappers.size === 0) disposeVirtualParagraphGroup(group)
}

export function removeVirtualParagraphWrapper(wrapper: HTMLElement): void {
  const group = getVirtualParagraphGroupForWrapper(wrapper)
  if (group) {
    dropVirtualParagraphWrapper(group, wrapper)
  } else {
    markExtensionDrivenNodeRemoval(wrapper)
    wrapper.remove()
  }
}

/**
 * Restore the original ChildNode objects a translationOnly wrapper displaced,
 * re-inserting the SAME nodes at the wrapper's position (node-identity restore).
 * Synchronous on purpose: the walker can issue several translate calls against
 * one parent in a single tick, and a deferred restore would let a later call
 * find a wrapper whose registry entry is already consumed.
 * @returns the original nodes this call re-inserted
 */
function restoreTranslationOnlyWrapper(wrapper: HTMLElement): ChildNode[] {
  const originals = takeTranslationOnlyOriginals(wrapper)
  if (!originals) {
    // Translation never completed (spinner / error UI / empty result), so the
    // originals were never removed — removing the wrapper IS the restore.
    wrapper.remove()
    return []
  }

  const parent = wrapper.parentNode
  if (!parent) {
    // The host rebuilt the region that owned the wrapper; never force stale
    // nodes back into a framework-rebuilt DOM.
    return []
  }

  const restored: ChildNode[] = []
  for (const node of originals) {
    // A connected original outside the wrapper was re-attached by the host. One
    // inside it is a button the fallback kept live (putBackDisplacedButtons).
    if (node.isConnected && !wrapper.contains(node)) continue
    parent.insertBefore(node, wrapper)
    restored.push(node)
  }
  wrapper.remove()

  // Restored originals may carry wrappers from an older walk (cross-walk
  // nesting); finish those restores so "show original" leaves no translation.
  for (const node of restored) {
    if (!isHTMLElement(node)) continue
    const nested = node.classList.contains(CONTENT_WRAPPER_CLASS)
      ? [node]
      : [...node.querySelectorAll<HTMLElement>(`.${CONTENT_WRAPPER_CLASS}`)]
    for (const nestedWrapper of nested) {
      if (nestedWrapper.isConnected) removeTranslatedWrapperWithRestore(nestedWrapper)
    }
  }
  return restored
}

function restoreSwapRecord(record: TranslationOnlySwapRecord): void {
  for (const item of record.items) {
    if (!item.node.isConnected) continue
    // The framework rewrote this node since we swapped it — its current value
    // is host-owned content; never clobber it with our stale original.
    if (item.node.data.trim() !== item.translatedValue.trim()) continue
    markExtensionDrivenCharacterData(item.node, item.originalValue)
    item.node.data = item.originalValue
  }
  for (const item of record.attributeItems) {
    if (!item.element.isConnected) continue
    if (item.element.getAttribute(item.name) !== item.translatedValue) continue
    if (item.originalValue === null) item.element.removeAttribute(item.name)
    else item.element.setAttribute(item.name, item.originalValue)
  }
}

function finalizeTranslationOnlyAnchorIfEmpty(state: TranslationOnlyAnchorState): void {
  if (state.swaps.length > 0) return
  // A live virtual generation owns the anchor even with no swaps of its own:
  // single-element units register their records on descendant anchors, and
  // units still awaiting a provider need the marker and the Text cuts to stay.
  if (state.virtualGeneration !== undefined) return
  // Swaps are restored by now, so the cuts can be rejoined: restoreTextSplit
  // only rejoins when the fragments still add up to the original value.
  //
  // A cut whose source is no longer in the document is skipped rather than
  // rejoined. restoreTextSplit reads a detached source as "the host replaced
  // it" and deletes every tail that still holds its post-split value — right
  // for a framework rewrite, catastrophic here, because a fallback wrapper
  // parks the displaced original while its tails are the container's remaining
  // paragraphs. Leaving adjacent Text nodes behind is invisible; deleting the
  // rest of the page is not.
  state.splitRecords?.forEach((record) => {
    if (record.source.isConnected) restoreTextSplit(record)
  })
  state.splitRecords = undefined
  for (const { name, previousValue } of state.attributeAdjustments) {
    if (previousValue === null) state.anchor.removeAttribute(name)
    else state.anchor.setAttribute(name, previousValue)
  }
  unregisterTranslationOnlyAnchorState(state.anchor)
}

/**
 * Drop an anchor's swap records touching the given nodes WITHOUT writing any
 * values back — used when the fallback wrapper strategy takes over a run whose
 * previous swap was already restored (the displaced nodes now belong to the
 * wrapper's node-identity registry).
 */
export function dropTranslationOnlySwapRecordsForNodes(
  anchor: HTMLElement,
  nodes: readonly ChildNode[],
): void {
  const state = getTranslationOnlyAnchorState(anchor)
  if (!state) return
  dropTranslationOnlySwapRecords(
    state,
    state.swaps.filter(
      (record) =>
        swapRecordIntersectsNodes(record, nodes) || isTranslationOnlySwapRecordDead(record),
    ),
  )
  finalizeTranslationOnlyAnchorIfEmpty(state)
}

/**
 * Undo in-place text swaps registered on an anchor. With `filterNodes`, only
 * swap records whose nodes intersect those nodes are restored (the walker
 * toggles one run at a time); without it, everything is restored.
 * `keepRecords` is the retranslation mode: values return to source but the
 * records stay registered (expected text refreshed) so the anchor keeps being
 * monitored through the provider round-trip — a dropped re-swap must not
 * leave the region untranslated AND unwatched. The incoming swap replaces the
 * kept records.
 * @returns true when at least one swap record was restored
 */
export function restoreTranslationOnlySwapsForAnchor(
  anchor: HTMLElement,
  filterNodes?: readonly ChildNode[],
  options?: { keepRecords?: boolean },
): boolean {
  const state = getTranslationOnlyAnchorState(anchor)
  if (!state) {
    // Stale marker from a previous content-script realm: the payload is gone,
    // so the marker is the only thing left to clean up.
    anchor.removeAttribute(TRANSLATION_ONLY_ATTRIBUTE)
    return false
  }

  // A full restore that keeps nothing is the end of a virtual generation, so
  // release it here rather than at each call site: the anchor may only finalize
  // once no unit can still be waiting on it.
  if (!filterNodes && !options?.keepRecords) {
    state.virtualGeneration = undefined
  }

  // Records whose every node the host disconnected are unrestorable debris;
  // letting them linger would pin detached subtrees and hold the marker (and
  // the walker skip) forever.
  const deadRecords = state.swaps.filter(isTranslationOnlySwapRecordDead)
  dropTranslationOnlySwapRecords(state, deadRecords)

  const toRestore = state.swaps.filter(
    (record) => !filterNodes || swapRecordIntersectsNodes(record, filterNodes),
  )
  if (toRestore.length === 0) {
    finalizeTranslationOnlyAnchorIfEmpty(state)
    // Pruning emptied the anchor: the host rebuilt the translated content, so
    // a toggle pressing "hide" here has nothing left to hide — report the
    // clear so the caller flips OFF instead of translating the fresh content.
    return deadRecords.length > 0 && state.swaps.length === 0
  }

  toRestore.forEach(restoreSwapRecord)
  if (options?.keepRecords) {
    toRestore.forEach(refreshTranslationOnlySwapRecordExpectedText)
  } else {
    dropTranslationOnlySwapRecords(state, toRestore)
    finalizeTranslationOnlyAnchorIfEmpty(state)
  }
  return true
}

/**
 * Undo a whole virtual-paragraph generation on a translationOnly container:
 * the per-unit swaps, the wrappers still holding a spinner or an error, and
 * the Text cuts that made the units whole nodes.
 *
 * Order is load-bearing. Wrappers go first, because a wrapper sitting between
 * a cut source and its tail would block the rejoin, and because the fallback
 * strategy parks a unit's original nodes inside its wrapper. Descendant
 * anchors go next: a unit that is a single element registers its record on
 * that element, where an ancestor-only lookup would never find it. The
 * container itself goes last, ending the generation so the final restore can
 * rejoin the cuts and hand the marker and dir/lang back.
 */
export function teardownVirtualTranslationOnlyGeneration(layoutSource: HTMLElement): void {
  for (const wrapper of [
    ...layoutSource.querySelectorAll<HTMLElement>(`.${CONTENT_WRAPPER_CLASS}`),
  ]) {
    if (wrapper.isConnected) removeTranslatedWrapperWithRestore(wrapper)
  }

  for (const anchor of [
    ...layoutSource.querySelectorAll<HTMLElement>(`[${TRANSLATION_ONLY_ATTRIBUTE}]`),
  ]) {
    restoreTranslationOnlySwapsForAnchor(anchor)
  }

  // A full restore ends the generation and finalizes: cuts rejoined, marker and
  // dir/lang handed back.
  restoreTranslationOnlySwapsForAnchor(layoutSource)
}

/**
 * Remove translated wrapper and restore original content based on translation mode
 * @param wrapper - The translated wrapper element to remove
 * @returns for translationOnly wrappers, the original nodes re-inserted by the restore
 */
export function removeTranslatedWrapperWithRestore(wrapper: HTMLElement): ChildNode[] {
  // Every path below removes the wrapper (directly or via restore).
  markExtensionDrivenNodeRemoval(wrapper)
  const virtualParagraphGroup = getVirtualParagraphGroupForWrapper(wrapper)
  if (virtualParagraphGroup) {
    disposeVirtualParagraphGroup(virtualParagraphGroup)
    return []
  }

  const bilingualState = getBilingualTranslationStateForWrapper(wrapper)
  if (bilingualState) unregisterBilingualTranslationState(bilingualState)

  removeShadowHostInTranslatedWrapper(wrapper)

  const translationMode = wrapper.getAttribute(TRANSLATION_MODE_ATTRIBUTE)

  if (translationMode === "translationOnly") {
    return restoreTranslationOnlyWrapper(wrapper)
  }

  wrapper.remove()
  return []
}

export function removeAllTranslatedWrapperNodes(root: Document | ShadowRoot = document): void {
  const isInsideRoot = (source: HTMLElement) =>
    root.nodeType === Node.DOCUMENT_NODE
      ? source.ownerDocument === root && source.isConnected
      : source.getRootNode() === root || root.contains(source)

  getPendingBilingualTranslationStates()
    .filter((state) => isInsideRoot(state.layoutSource))
    .forEach(unregisterBilingualTranslationState)
  getPendingVirtualParagraphGroups()
    .filter((group) => isInsideRoot(group.layoutSource))
    .forEach(disposeVirtualParagraphGroup)
  const translatedNodes = deepQueryTopLevelSelector(root, isTranslatedWrapperNode)
  translatedNodes.forEach((contentWrapperNode) => {
    removeTranslatedWrapperWithRestore(contentWrapperNode)
  })
  // In-place-swapped paragraphs have no wrapper; their anchors are found by
  // marker attribute. Collect ALL matches — nested anchors are independent.
  const swapAnchors = deepQueryAllSelector(root, (element) =>
    element.hasAttribute(TRANSLATION_ONLY_ATTRIBUTE),
  )
  swapAnchors.forEach((anchor) => restoreTranslationOnlySwapsForAnchor(anchor))
  restoreLatexmlTextBoxes(root)
}

function writeAttribute(element: Element, name: string, value: string | null): void {
  if (value === null) element.removeAttribute(name)
  else element.setAttribute(name, value)
}

/**
 * Writes into `copy`, a deep copy of `live` that still matches it node for node, what `live`
 * read before translationOnly changed it, as the restores above put it back on the page: a
 * swapped text node or attribute gets its original (`restoreSwapRecord`), an anchor the
 * `dir` and `lang` it had, and the nodes a fallback wrapper displaced go in where the
 * wrapper's copy was (`restoreTranslationOnlyWrapper`). The copy of every translationOnly
 * wrapper this content runtime made goes, whatever it holds yet: what the page says there
 * is on the page beside it, or has just gone back in. `live` is left as it is. So is the
 * copy of any other wrapper, a bilingual one or one a content runtime that is gone left
 * behind: whoever made the copy deals with those, as it has to on a page with no content
 * runtime to ask.
 */
export function restoreSourceInCopy(live: Node, copy: Node): void {
  const sourceTexts = new Map<Node, string>()
  const swappedAttributes = new Map<Node, TranslationOnlySwapAttributeItem[]>()

  const restore = (liveNode: Node, copyNode: Node): void => {
    if (isTextNode(liveNode)) {
      const sourceText = sourceTexts.get(liveNode)
      if (sourceText !== undefined) (copyNode as Text).data = sourceText
      return
    }

    if (isHTMLElement(liveNode)) {
      const copyElement = copyNode as HTMLElement
      if (isTranslatedWrapperNode(liveNode)) {
        if (!isOwnTranslationOnlyWrapper(liveNode)) return
        for (const original of getTranslationOnlyOriginals(liveNode) ?? []) {
          if (original.isConnected && !liveNode.contains(original)) continue
          const restored = copyElement.ownerDocument.importNode(original, true)
          // Into the tree before it is walked: an original that is a wrapper from an older
          // walk puts its own originals in before itself.
          copyElement.before(restored)
          restore(original, restored)
        }
        copyElement.remove()
        return
      }

      // An anchor comes before the nodes its swaps wrote, which are inside it.
      const anchorState = getTranslationOnlyAnchorState(liveNode)
      for (const record of anchorState?.swaps ?? []) {
        for (const item of record.items) {
          if (holdsSwappedText(item)) sourceTexts.set(item.node, item.originalValue)
        }
        for (const item of record.attributeItems) {
          swappedAttributes.set(item.element, [
            ...(swappedAttributes.get(item.element) ?? []),
            item,
          ])
        }
      }
      for (const { name, previousValue } of anchorState?.attributeAdjustments ?? []) {
        writeAttribute(copyElement, name, previousValue)
      }
      for (const item of swappedAttributes.get(liveNode) ?? []) {
        if (liveNode.getAttribute(item.name) === item.translatedValue) {
          writeAttribute(copyElement, item.name, item.originalValue)
        }
      }
    }

    let liveChild = liveNode.firstChild
    let copyChild = copyNode.firstChild
    while (liveChild && copyChild) {
      // Read before the child is restored: a wrapper's copy leaves the tree there.
      const nextCopyChild = copyChild.nextSibling
      restore(liveChild, copyChild)
      liveChild = liveChild.nextSibling
      copyChild = nextCopyChild
    }
  }

  restore(live, copy)
}
