import { AnchoredToastProvider } from "@/components/ui/base-ui/toast"
import FloatingButton from "./components/floating-button"
import PdfViewerButton from "./components/pdf-viewer-button"
import SiteIntro from "./components/site-intro"
import { PictureRuntime } from "./image-translation/ui/picture-runtime"
import { MangaRuntime } from "./manga/ui/manga-runtime"

// Corner toasts render in the selection UI; see ../selection/app.tsx.
// `portalContainer` is the themed wrapper, for the same reason as there.
export default function App({ portalContainer }: { portalContainer: HTMLElement }) {
  return (
    <AnchoredToastProvider portalProps={{ container: portalContainer }}>
      <FloatingButton />
      <PdfViewerButton />
      <SiteIntro />
      <MangaRuntime />
      <PictureRuntime />
    </AnchoredToastProvider>
  )
}
