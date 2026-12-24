export type { AnnotateFailure, AnnotateResult, AnnotationControllerOptions } from "./controller"
export {
  AnnotationController,
  disposeAnnotationController,
  getAnnotationController,
  peekAnnotationController,
} from "./controller"
export type { MarkedText } from "./page-highlights"
export { readMarkedText, readPageHighlights } from "./page-highlights"
export { PageMarks } from "./page-marks"
export type { AnnotationRecord, AnnotationStatus } from "./types"
