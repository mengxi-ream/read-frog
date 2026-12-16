import type { ReactNode } from "react"
import { PDF_READER_PATH } from "@read-frog/definitions"
import { useAtom } from "jotai"
import { Link } from "react-router"
import { buttonVariants } from "@/components/ui/base-ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/base-ui/card"
import { Switch } from "@/components/ui/base-ui/switch"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { i18n } from "@/utils/i18n"
import { hasPdfViewerButton } from "@/utils/pdf-reader-handoff/viewer-button"
import { cn } from "@/utils/styles/utils"
import { ConfigItem } from "../../components/config-item"
import { ConfigSection } from "../../components/config-section"
import { PageLayout } from "../../components/page-layout"
import { WebsiteLink } from "../../components/website-link"
import { EbookPreview } from "./ebook-preview"
import { LibraryActions } from "./library-section"
import { PdfPreview } from "./pdf-preview"

const PDF_TRANSLATION_PATH = "/pdf-translation"

/**
 * One kind of file: its preview on top, then what it does and the buttons into the website. The
 * preview shrinks against the card rather than the page, as the card is a container itself.
 */
function FileCard({
  id,
  preview,
  title,
  description,
  children,
}: {
  id: string
  preview: ReactNode
  title: string
  description: string
  children: ReactNode
}) {
  return (
    <Card id={id} className="gap-0 py-0">
      <div className="@container border-b *:rounded-none">{preview}</div>
      <CardHeader className="pt-4">
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="mt-auto flex flex-col gap-3 pt-4 pb-4">{children}</CardContent>
    </Card>
  )
}

function ViewerButtonItem() {
  const [pdf, setPdf] = useAtom(configFieldsAtomMap.pdf)

  return (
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
  )
}

/**
 * PDFs and ebooks are the website's: translated and read there, with the extension's tools, which
 * can't reach into the browser's own PDF viewer. A card each leads into it. What's left to set is
 * the button that brings a PDF from that viewer to the reader; the ebook reader is a web page to
 * the extension, so its translation follows the web page settings.
 */
export function FileTranslationPage() {
  return (
    <PageLayout
      title={i18n.t("options.fileTranslation.title")}
      description={i18n.t("options.fileTranslation.pageDescription")}
      innerClassName="flex flex-col gap-10"
    >
      <div className="grid grid-cols-1 gap-4 @2xl:grid-cols-2">
        <FileCard
          id="pdf"
          preview={<PdfPreview />}
          title={i18n.t("options.pdf.title")}
          description={i18n.t("options.pdf.description")}
        >
          <div className="flex flex-wrap gap-2">
            <WebsiteLink path={PDF_TRANSLATION_PATH} variant="default">
              {i18n.t("options.pdf.translate.title")}
            </WebsiteLink>
            <WebsiteLink path={PDF_READER_PATH}>{i18n.t("options.pdf.read.title")}</WebsiteLink>
          </div>
        </FileCard>
        <FileCard
          id="ebooks"
          preview={<EbookPreview />}
          title={i18n.t("options.ebooks.title")}
          description={i18n.t("options.ebooks.description")}
        >
          <LibraryActions />
        </FileCard>
      </div>
      <ConfigSection
        id="file-translation-settings"
        title={i18n.t("options.fileTranslation.settings")}
      >
        {hasPdfViewerButton() && <ViewerButtonItem />}
        <ConfigItem
          id="ebook-translation"
          title={i18n.t("options.ebooks.translation.title")}
          description={i18n.t("options.ebooks.translation.description")}
        >
          <Link
            to="/page-translation"
            className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
          >
            {i18n.t("options.translation.title")}
          </Link>
        </ConfigItem>
      </ConfigSection>
    </PageLayout>
  )
}
