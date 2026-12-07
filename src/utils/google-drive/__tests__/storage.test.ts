import { dequal } from "dequal"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { addBackup, getAllBackupsWithMetadata } from "@/utils/backup/storage"
import { ConfigVersionTooNewError } from "@/utils/config/errors"
import { CONFIG_SCHEMA_VERSION, DEFAULT_CONFIG } from "@/utils/constants/config"
import { downloadFile, findFileInAppData } from "../api"
import { getRemoteConfigAndMetaWithUserEmail } from "../storage"

vi.mock("../api", () => ({
  downloadFile: vi.fn<(...args: any[]) => any>(),
  findFileInAppData: vi.fn<(...args: any[]) => any>(),
  uploadFile: vi.fn<(...args: any[]) => any>(),
}))

vi.mock("../auth", () => ({
  getValidAccessToken: vi.fn<(...args: any[]) => any>(async () => "token"),
  getGoogleUserInfo: vi.fn<(...args: any[]) => any>(async () => ({ email: "a@test.com" })),
}))

function remoteFile(value: unknown, schemaVersion: number, meta: Record<string, unknown> = {}) {
  vi.mocked(findFileInAppData).mockResolvedValue({ id: "file-1" } as never)
  vi.mocked(downloadFile).mockResolvedValue(
    JSON.stringify({ value, meta: { schemaVersion, lastModifiedAt: 5, ...meta } }),
  )
}

describe("getRemoteConfigAndMetaWithUserEmail", () => {
  beforeEach(() => {
    fakeBrowser.reset()
    vi.clearAllMocks()
  })

  it("keeps when the copy's browser last changed the parts cloud sync keeps in step, on its clock", async () => {
    remoteFile(structuredClone(DEFAULT_CONFIG), CONFIG_SCHEMA_VERSION, { syncedPartsModifiedAt: 3 })

    const { configValueAndMeta } = await getRemoteConfigAndMetaWithUserEmail()

    expect(configValueAndMeta?.meta).toEqual({
      schemaVersion: CONFIG_SCHEMA_VERSION,
      lastModifiedAt: 5,
      syncedPartsModifiedAt: 3,
      syncedPartsFromDrive: true,
    })
  })

  it("has no such time for a copy from a build that does not write it, its time on its clock", async () => {
    remoteFile(structuredClone(DEFAULT_CONFIG), CONFIG_SCHEMA_VERSION)

    const { configValueAndMeta } = await getRemoteConfigAndMetaWithUserEmail()

    expect(configValueAndMeta?.meta).not.toHaveProperty("syncedPartsModifiedAt")
    expect(configValueAndMeta?.meta.syncedPartsFromDrive).toBe(true)
  })

  it("repairs the part of the Drive config that fails, keeping the file as it was in the backups", async () => {
    const remote = { ...structuredClone(DEFAULT_CONFIG), floatingButton: "on", uiLanguage: "ja" }
    remoteFile(remote, CONFIG_SCHEMA_VERSION)

    const { configValueAndMeta } = await getRemoteConfigAndMetaWithUserEmail()

    expect(configValueAndMeta?.value.floatingButton).toEqual(DEFAULT_CONFIG.floatingButton)
    expect(configValueAndMeta?.value.uiLanguage).toBe("ja")
    expect(await getAllBackupsWithMetadata()).toMatchObject([
      { schemaVersion: CONFIG_SCHEMA_VERSION, config: remote },
    ])
  })

  it("takes a Drive file that is not a whole config for no file, and keeps nothing of it", async () => {
    for (const value of [null, {}, []]) {
      remoteFile(value, CONFIG_SCHEMA_VERSION)

      const { configValueAndMeta, email } = await getRemoteConfigAndMetaWithUserEmail()

      expect(configValueAndMeta).toBeNull()
      expect(email).toBe("a@test.com")
    }
    expect(await getAllBackupsWithMetadata()).toEqual([])
  })

  it("keeps a Drive file that needs repairs in the backups once, however often it is read", async () => {
    const remote = { ...structuredClone(DEFAULT_CONFIG), floatingButton: "on" }
    remoteFile(remote, CONFIG_SCHEMA_VERSION)

    await getRemoteConfigAndMetaWithUserEmail()
    // A newer backup since does not make it go in again.
    await addBackup(structuredClone(DEFAULT_CONFIG), "1.0.0")
    await getRemoteConfigAndMetaWithUserEmail()
    await getRemoteConfigAndMetaWithUserEmail()

    const backups = await getAllBackupsWithMetadata()
    expect(backups).toHaveLength(2)
    expect(backups.filter((backup) => dequal(backup.config, remote))).toHaveLength(1)
  })

  it("backs up nothing for a Drive config that is valid", async () => {
    remoteFile(structuredClone(DEFAULT_CONFIG), CONFIG_SCHEMA_VERSION)

    await getRemoteConfigAndMetaWithUserEmail()

    expect(await getAllBackupsWithMetadata()).toEqual([])
  })

  it("refuses a Drive config from a newer version instead of repairing it", async () => {
    remoteFile(structuredClone(DEFAULT_CONFIG), CONFIG_SCHEMA_VERSION + 1)

    await expect(getRemoteConfigAndMetaWithUserEmail()).rejects.toThrow(ConfigVersionTooNewError)
    expect(await getAllBackupsWithMetadata()).toEqual([])
  })
})
