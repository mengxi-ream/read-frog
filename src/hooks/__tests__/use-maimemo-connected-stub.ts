import type { MaimemoConnectedOptions } from "../use-maimemo-connected"
import type { ConnectedAppStates } from "@/utils/connected-apps/action-settings"
import { useAtomValue } from "jotai"
import { configFieldsAtomMap } from "@/utils/atoms/config"

// For tests that render a part reading Maimemo's connection but are not about
// it: `vi.mock("@/hooks/use-maimemo-connected", () => import(<this file>))`.
// No query: Anki comes from the config, as in the hook, and Maimemo is what
// `maimemoConnectedStub.connected` says (undefined: not answered yet).

export const maimemoConnectedStub: { connected: boolean | undefined } = { connected: false }

export function useMaimemoConnected(_options?: MaimemoConnectedOptions): boolean | undefined {
  return maimemoConnectedStub.connected
}

export function useConnectedAppStates({
  maimemoWhileUnknown = false,
}: MaimemoConnectedOptions & { maimemoWhileUnknown?: boolean } = {}): ConnectedAppStates {
  const apps = useAtomValue(configFieldsAtomMap.connectedApps)
  return {
    anki: apps.anki.connected,
    maimemo: maimemoConnectedStub.connected ?? maimemoWhileUnknown,
  }
}
