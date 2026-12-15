import type { APIProviderConfig } from "@read-frog/providers"
import { isLLMProviderConfig, resolveModelId } from "@read-frog/providers"
import { useSelector } from "@tanstack/react-store"
import { useAtom } from "jotai"
import { useId } from "react"
import { Field, FieldContent, FieldDescription, FieldLabel } from "@/components/ui/base-ui/field"
import { Switch } from "@/components/ui/base-ui/switch"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { ownModelReadsImages } from "@/utils/chat/image-input"
import { i18n } from "@/utils/i18n"
import { withForm } from "./form"

/**
 * Whether Chat sends this provider's model the images the user attaches. It
 * starts as the model is known (`isKnownToReadImages`); what the user sets
 * here is kept for the provider (`config.chat.imageInput`).
 */
export const ChatImagesField = withForm({
  ...{ defaultValues: {} as APIProviderConfig },
  render: function Render({ form }) {
    const providerConfig = useSelector(form.store, (state) => state.values)
    const [chat, setChat] = useAtom(configFieldsAtomMap.chat)
    const id = useId()

    if (!isLLMProviderConfig(providerConfig)) return null

    const checked = ownModelReadsImages(
      providerConfig.id,
      resolveModelId(providerConfig.model),
      chat.imageInput,
    )

    return (
      <Field orientation="horizontal">
        <FieldContent>
          <FieldLabel htmlFor={id}>
            {i18n.t("options.apiProviders.form.chatImages.title")}
          </FieldLabel>
          <FieldDescription>{i18n.t("options.apiProviders.form.chatImages.hint")}</FieldDescription>
        </FieldContent>
        <Switch
          id={id}
          checked={checked}
          onCheckedChange={(value) =>
            void setChat({ imageInput: { ...chat.imageInput, [providerConfig.id]: value } })
          }
        />
      </Field>
    )
  },
})
