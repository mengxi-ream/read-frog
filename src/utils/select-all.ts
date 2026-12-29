import { isBodyRendered } from "@/utils/shadow-root"

// 选区工具栏和悬浮按钮各在一个 content script 里注册自己的 host，监听器互不相通。
// 所以每个监听器都只看 DOM：用这个属性找到所有 Read Frog 组件，用 :hover 判断鼠标在哪个组件上，
// 这样不管哪个监听器先跑，结果都一样。
export const PROTECTED_HOST_ATTRIBUTE = "data-read-frog-select-all-protected"

// 页内侧边栏的 host 用这个值：里面是 iframe，焦点在面板里时它自己的文档自己全选。
// Firefox 把鼠标在 iframe 上算作 hover 它的 host，按 D 处理会吞掉网页的全选。
export const PROTECTED_FRAME_HOST = "frame"

export function protectSelectAllShadowRoot(shadowHost: HTMLElement, wrapper: HTMLElement) {
  shadowHost.setAttribute(PROTECTED_HOST_ATTRIBUTE, "")

  window.addEventListener(
    "keydown",
    (e) => {
      // 只处理 Ctrl+A (Windows/Linux) 或 Cmd+A (Mac)
      // metaKey 是 Mac 的 Command 键
      // ctrlKey 是 Windows 的 Ctrl 键
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a" && !e.shiftKey) {
        // 组件已被移除（如扩展更新后）→ 这个监听器不再处理
        if (!shadowHost.isConnected) return

        const hosts = getProtectedHosts()
        const active = document.activeElement
        const focusedHost = hosts.find((host) => host === active)

        /* --- 分五种情况 --- */
        if (focusedHost) {
          // A. 焦点在某个组件的输入框里 → 放行默认行为
          // 焦点在组件的按钮上（如打开翻译卡片后）则和焦点在 body 一样处理
          if (isEditableElement(getDeepActiveElement(focusedHost))) return
        } else {
          if (isEditableElement(active)) {
            // B. 焦点在可编辑元素中（输入框、文本区域等）→ 放行默认行为
            return
          }

          // C. 当焦点在页面的其他 shadow root 内（active 是其他 shadow host）→ 放行默认行为
          if (active && (active as HTMLElement).shadowRoot) {
            return
          }
        }

        const hoveredHost = hosts.find(
          (host) =>
            host.matches(":hover") &&
            host.getAttribute(PROTECTED_HOST_ATTRIBUTE) !== PROTECTED_FRAME_HOST,
        )
        if (hoveredHost) {
          // D. 鼠标悬停在某个组件里 → 自定义"组件专选"，由那个组件自己的监听器执行
          e.preventDefault()
          e.stopPropagation()
          if (hoveredHost === shadowHost) requestAnimationFrame(() => selectAllInside(wrapper))
          return
        }

        // E. 其它情况（宿主页面全选，但排除所有组件）
        // 没有任何交互时 → active = document.body
        // 只有当焦点在 body、无焦点或在组件里时，才执行"排除组件的全选"
        // 如果焦点在其他元素上（如 canvas 等），可能有应用自己的处理逻辑，不应干预
        // 点击了 canvas（如 Excalidraw） → <canvas> 元素
        if (active === document.body || !active || focusedHost) {
          e.preventDefault()
          e.stopPropagation()
          // 每个组件的监听器都会走到这里，重建出的选区相同，先后顺序不影响结果
          requestAnimationFrame(rebuildSelectionWithoutHosts)
        }
      }
    },
    true, // capture
  )
}

function getProtectedHosts() {
  return [...document.querySelectorAll<HTMLElement>(`[${PROTECTED_HOST_ATTRIBUTE}]`)]
}

/* 焦点在 shadow root 里时，document.activeElement 只是 host，要逐层往里找 */
function getDeepActiveElement(host: Element) {
  let active = host
  while (active.shadowRoot?.activeElement) active = active.shadowRoot.activeElement
  return active
}

/* 检查元素是否可编辑 */
function isEditableElement(element: Element | null): boolean {
  if (!element) return false

  const tagName = element.tagName.toLowerCase()

  // 检查 input 元素（排除非文本类型）
  if (tagName === "input") {
    const inputType = (element as HTMLInputElement).type.toLowerCase()
    const textInputTypes = ["text", "password", "search", "tel", "url", "email"]
    return textInputTypes.includes(inputType)
  }

  // 检查 textarea
  if (tagName === "textarea") {
    return true
  }

  // 检查 contenteditable
  const contentEditable = element.getAttribute("contenteditable")
  if (contentEditable === "true" || contentEditable === "") {
    return true
  }

  return false
}

/* 全选组件内部（只需 1 个 Range） */
function selectAllInside(root: HTMLElement) {
  const sel = window.getSelection()
  if (!sel) return
  sel.removeAllRanges()

  const range = document.createRange()
  range.selectNodeContents(root) // 选中整个 wrapper ⭐
  sel.addRange(range) // 立即呈现高亮
}

// 选中整个页面，但跳过所有组件的 shadow host。
// “整个页面”通常是 <body>；阅读模式（如简悦）隐藏 <body>、把正文放在它旁边时，
// 是 <html> 里 <body> 之后的部分，组件这时也挂在 <html> 下 (#2370)。
// 每个 host 把页面切成前后两段。Firefox 保留全部 range，Chrome 只保留第一个。
// 组件挂载时在页面末尾，但页面之后还会往末尾加内容（登录弹层、portal、广告等），
// 这些内容在第二段里，Chrome 会丢掉 (#2563)。这时把组件挪到页面末尾再选一次，
// 组件之前就是整个页面，一个 range 就够了。
function rebuildSelectionWithoutHosts() {
  const sel = window.getSelection()
  if (!sel) return

  const page: MovableParent = isBodyRendered() ? document.body : document.documentElement
  if (selectPageWithoutHosts(sel, page)) return

  for (const host of getProtectedHosts()) {
    if (host.parentNode === page && canMoveHost(page, host)) moveToEnd(page, host)
  }
  selectPageWithoutHosts(sel, page)
}

// 页内侧边栏的 host 里是 iframe。没有 moveBefore 的浏览器（Safari、旧版 Chromium）挪它，面板会重新加载，
// 里面没发出去的输入、翻译的结果都会丢，所以它留在原处。其它组件挪到它后面，它前面的页面仍是一个 range；
// 只有页面后来接在它后面的内容选不上。
function canMoveHost(parent: MovableParent, host: HTMLElement) {
  return !!parent.moveBefore || host.getAttribute(PROTECTED_HOST_ATTRIBUTE) !== PROTECTED_FRAME_HOST
}

/* 返回浏览器是否保留了所有 range */
function selectPageWithoutHosts(sel: Selection, page: HTMLElement) {
  sel.removeAllRanges()

  const rest = document.createRange()
  rest.selectNodeContents(page)
  if (page === document.documentElement && document.body) rest.setStartAfter(document.body)

  const ranges: Range[] = []
  for (const host of getProtectedHosts()) {
    if (!rest.intersectsNode(host)) continue
    const before = rest.cloneRange()
    before.setEndBefore(host)
    ranges.push(before)
    rest.setStartAfter(host)
  }
  ranges.push(rest)

  const nonEmpty = ranges.filter((range) => !range.collapsed)
  for (const range of nonEmpty) sel.addRange(range)
  return sel.rangeCount === nonEmpty.length
}

/* TypeScript 的 DOM 类型还没有在元素上声明 moveBefore */
type MovableParent = HTMLElement & { moveBefore?: (node: Node, child: Node | null) => void }

/* moveBefore 移动时保留组件的状态（焦点、滚动位置、动画）；不支持的浏览器退回普通移动 */
function moveToEnd(parent: MovableParent, node: HTMLElement) {
  if (parent.moveBefore) parent.moveBefore(node, null)
  else parent.append(node)
}
