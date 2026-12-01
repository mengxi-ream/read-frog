import { PDF_READER_PATH } from "@read-frog/definitions"
import { IconExternalLink } from "@tabler/icons-react"
import { useAtom } from "jotai"
import { buttonVariants } from "@/components/ui/base-ui/button"
import { Switch } from "@/components/ui/base-ui/switch"
import { env } from "@/env"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { i18n } from "@/utils/i18n"
import { hasPdfViewerButton } from "@/utils/pdf-reader-handoff/viewer-button"
import { cn } from "@/utils/styles/utils"
import { ConfigItem } from "../../components/config-item"
import { ConfigSection } from "../../components/config-section"
import { PageLayout } from "../../components/page-layout"
import { PdfPreview } from "./pdf-preview"

const PDF_TRANSLATION_PATH = "/pdf-translation"

/** A link to one of the website's PDF pages, in a new tab. */
function WebsiteLink({ path }: { path: string }) {
  return (
    <a
      href={new URL(path, env.WXT_WEBSITE_URL).href}
      target="_blank"
      rel="noopener noreferrer"
      className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
    >
      <IconExternalLink />
      {i18n.t("options.pdf.open")}
    </a>
  )
}

/**
 * PDFs are the website's: translating one, and reading one with the extension's tools, which
 * can't reach into the browser's own PDF viewer. The only setting is the button that brings a
 * PDF from that viewer to the reader.
 */
export function PdfPage() {
  const [pdf, setPdf] = useAtom(configFieldsAtomMap.pdf)

  return (
    <PageLayout
      title={i18n.t("options.pdf.title")}
      description={i18n.t("options.pdf.pageDescription")}
      innerClassName="flex flex-col gap-10"
    >
      {hasPdfViewerButton() && <PdfPreview />}
      <ConfigSection id="pdf-translate" title={i18n.t("options.pdf.translate.title")}>
        <ConfigItem description={i18n.t("options.pdf.translate.description")}>
          <WebsiteLink path={PDF_TRANSLATION_PATH} />
        </ConfigItem>
      </ConfigSection>
      <ConfigSection id="pdf-read" title={i18n.t("options.pdf.read.title")}>
        <ConfigItem description={i18n.t("options.pdf.read.description")}>
          <WebsiteLink path={PDF_READER_PATH} />
        </ConfigItem>
        {hasPdfViewerButton() && (
          <ConfigItem
            id="pdf-viewer-button"
            title={i18n.t("options.pdf.read.viewerButton.title")}
            description={i18n.t("options.pdf.read.viewerButton.description")}
          >
            <Switch
              aria-label={i18n.t("options.pdf.read.viewerButton.title")}
              checked={pdf.viewerButton}
              onCheckedChange={(viewerButton) => {
                void setPdf({ ...pdf, viewerButton })
              }}
            />
          </ConfigItem>
        )}
      </ConfigSection>
    </PageLayout>
  )
}
