// X serves two pages, and both have to work: the old one marks its player with test ids and its
// media view with `aria-modal`; the new one, read on x.com on 2026-12-29, marks neither.
export const XCOM_PAGES = ["old", "new"] as const
export type XcomPage = (typeof XCOM_PAGES)[number]

const CONTROLS = {
  old: `<div>
      <div class="line"><div><div aria-label="Seek slider" role="slider"></div></div></div>
      <div class="row">
        <div><button role="button" aria-label="Pause"><div dir="auto"><svg></svg><span></span></div></button></div>
        <div>
          <div><button role="button" aria-label="Mute"><div dir="auto"><svg></svg><span></span></div></button>
            <div><div role="slider" aria-label="Volume slider"></div></div></div>
          <div><button role="button" aria-label="Full screen"><div dir="auto"><svg></svg></div></button></div>
        </div>
      </div>
    </div>`,
  new: `<div>
      <div class="line" dir="ltr"><div role="group" aria-label="Seek slider"><div role="slider" aria-label="Seek slider"></div></div></div>
      <div class="row" dir="ltr">
        <div><button type="button" aria-label="Pause"><span><span><svg></svg></span></span></button></div>
        <div>
          <div></div>
          <div>
            <button type="button" aria-label="Show captions"><span><span><svg></svg></span></span></button>
            <div><button type="button" aria-label="Unmute"><span><span><svg></svg></span></span></button></div>
            <div><div inert=""><button type="button" aria-label="Full screen"><span><span><svg></svg></span></span></button></div><a href="/NASA/status/1/video/1"></a></div>
          </div>
        </div>
      </div>
    </div>`,
}

// With the controls away, both leave a button to unmute, and the new page its row as well.
const PREVIEW = {
  old: `<div><div><button role="button" aria-label="Unmute"><div><svg></svg></div></button></div></div>`,
  new: `<div>
      <button type="button" aria-hidden="true" aria-label="Pause"></button>
      <div class="row" dir="ltr"><div><button type="button" aria-label="Pause"><span><svg></svg></span></button></div></div>
      <div><button type="button" aria-label="Unmute"><span><svg></svg></span></button></div>
    </div>`,
}

export function playerHTML(page: XcomPage, { controls = false } = {}): string {
  const overlay = controls ? CONTROLS[page] : PREVIEW[page]
  return page === "old"
    ? `<div class="player" data-testid="videoComponent"><div><div><video></video></div></div><div>${overlay}</div></div>`
    : `<div role="group" aria-label="Video"><div class="player"><video></video><div>${overlay}</div></div></div>`
}

export function postHTML(page: XcomPage, statusId: string): string {
  return `<article><a href="/NASA/status/${statusId}">1h</a>${playerHTML(page)}</article>`
}

/** The media view's dialog, whose slides are one item each, with the replies beside them. */
export function mediaViewHTML(page: XcomPage, { slides = 1, reply = "" } = {}): string {
  const slide = `<li role="listitem">${playerHTML(page)}</li>`
  const modal = page === "old" ? ` aria-modal="true"` : ""
  return `<div role="dialog"${modal}><ul role="list">${slide.repeat(slides)}</ul><div>${reply}</div></div>`
}
