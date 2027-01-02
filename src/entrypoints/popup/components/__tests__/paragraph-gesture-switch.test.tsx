// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { expect, it } from "vitest"
import { storage } from "#imports"
import { configAtom } from "@/utils/atoms/config"
import { CONFIG_STORAGE_KEY, DEFAULT_CONFIG } from "@/utils/constants/config"
import { ParagraphGestureSwitch } from "../paragraph-gesture-switch"

it("turns a gesture that an earlier popup turned off back on", async () => {
  const config = structuredClone(DEFAULT_CONFIG)
  config.pageTranslation.gestures.paragraph = "doubleTap"
  await storage.setItem(`local:${CONFIG_STORAGE_KEY}`, config)
  const store = createStore()
  store.set(configAtom, config)
  const openPopup = () =>
    render(
      <Provider store={store}>
        <ParagraphGestureSwitch />
      </Provider>,
    )
  const gesture = () => store.get(configAtom).pageTranslation.gestures.paragraph

  openPopup()
  fireEvent.click(screen.getByRole("switch", { name: /doubleTap/ }))
  await waitFor(() => expect(gesture()).toBe("none"))
  cleanup()

  openPopup()
  fireEvent.click(await screen.findByRole("switch", { name: /doubleTap/ }))
  await waitFor(() => expect(gesture()).toBe("doubleTap"))
})
