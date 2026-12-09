import type { SupportedUiLocale } from "@/utils/i18n/locales"

/**
 * A client's message and the seller's reply to it, as the preview's chat shows them: the reply
 * written in the reader's language, and what input translation turns it into, in the client's.
 */
export interface PreviewConversation {
  clientMessage: string
  reply: string
  translatedReply: string
}

const ENGLISH_CLIENT_MESSAGE = "Hi, what's your best price for 500 units to Hamburg?"
const ENGLISH_REPLY =
  "Sure. It's $12.80 per unit, CIF Hamburg, shipped within 25 days of your deposit."
const CHINESE_REPLY = "没问题，每件 12.80 美元，CIF 汉堡，收到定金后 25 天内发货。"

function toEnglishClient(reply: string): PreviewConversation {
  return { clientMessage: ENGLISH_CLIENT_MESSAGE, reply, translatedReply: ENGLISH_REPLY }
}

// The client writes in English, and to someone reading in English, in Chinese, as the layout
// preview's samples do (utils/layout-host/sample.ts).
export const PREVIEW_CONVERSATIONS: Record<SupportedUiLocale, PreviewConversation> = {
  en: {
    clientMessage: "你好，500 件发到汉堡，最低什么价？",
    reply: ENGLISH_REPLY,
    translatedReply: CHINESE_REPLY,
  },
  "zh-CN": toEnglishClient(CHINESE_REPLY),
  "zh-TW": toEnglishClient("沒問題，每件 12.80 美元，CIF 漢堡，收到訂金後 25 天內出貨。"),
  ja: toEnglishClient(
    "承知しました。1 個 12.80 ドル（CIF ハンブルク）で、前金の受領後 25 日以内に出荷します。",
  ),
  ko: toEnglishClient(
    "네, 개당 12.80달러(CIF 함부르크)이고, 계약금 입금 후 25일 이내에 출고됩니다.",
  ),
  ru: toEnglishClient(
    "Конечно: 12,80 $ за штуку, CIF Гамбург, отгрузка в течение 25 дней после предоплаты.",
  ),
  tr: toEnglishClient(
    "Tabii, adet fiyatı 12,80 $, CIF Hamburg; ön ödemeden sonra 25 gün içinde sevk edilir.",
  ),
  vi: toEnglishClient(
    "Dạ được, 12,80 USD/chiếc, CIF Hamburg, giao trong 25 ngày sau khi nhận tiền cọc.",
  ),
  es: toEnglishClient(
    "Claro, 12,80 $ por unidad, CIF Hamburgo, con envío en 25 días tras recibir el anticipo.",
  ),
  az: toEnglishClient(
    "Əlbəttə, ədədi 12,80 $, CIF Hamburq; ilkin ödənişdən sonra 25 gün ərzində göndərilir.",
  ),
}
