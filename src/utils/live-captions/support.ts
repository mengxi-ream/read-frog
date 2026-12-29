/**
 * Whether this browser has an `AudioSource`; every way into live captions follows this.
 * Firefox does from 149, the first with `captureStream`: the older `mozCaptureStream` mutes the
 * page for good. Safari has neither that nor a tab capture.
 */
export const HAS_LIVE_CAPTIONS =
  import.meta.env.BROWSER === "firefox"
    ? typeof HTMLMediaElement !== "undefined" && "captureStream" in HTMLMediaElement.prototype
    : import.meta.env.BROWSER !== "safari"
