// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen } from "@testing-library/react"
import { createAuthClient } from "better-auth/react"
import { expect, it, vi } from "vitest"
import { TooltipProvider } from "@/components/ui/base-ui/tooltip"
import { CloudSyncConfigItem } from ".."

const mocks = vi.hoisted(() => ({
  authClient: null as unknown,
  getSession: vi.fn<() => Promise<Response>>(),
}))

vi.mock("@/utils/i18n", () => ({ i18n: { t: (key: string) => key } }))
vi.mock("@/utils/auth/host-permission", () => ({
  hasAccountHostPermission: async () => true,
  requestAccountHostPermission: async () => true,
}))
vi.mock("@/utils/auth/auth-client", () => ({
  get authClient() {
    return mocks.authClient
  },
}))
vi.mock("@/utils/orpc/client", () => ({
  orpc: {
    billing: {
      status: {
        queryKey: () => ["billing", "status"],
        queryOptions: (options: object) => ({ ...options, queryFn: async () => ({ plan: "pro" }) }),
      },
    },
  },
}))
vi.mock("@/utils/config-sync/use-config-sync", () => ({ useConfigSyncState: () => null }))

const answer = (status: number, body: unknown) =>
  Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    }),
  )

it("says the sign-in check failed and offers a retry, which brings the switch back", async () => {
  mocks.authClient = createAuthClient({
    baseURL: "https://api.example.com",
    fetchOptions: { customFetchImpl: () => mocks.getSession() },
  })
  mocks.getSession.mockImplementation(() => answer(500, {}))
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider>
        <CloudSyncConfigItem />
      </TooltipProvider>
    </QueryClientProvider>,
  )

  const retry = await screen.findByRole("button", { name: "account.checkFailedRetry" })
  expect(screen.getByText("account.checkFailed")).toBeInTheDocument()

  mocks.getSession.mockImplementation(() =>
    answer(200, { session: { id: "s1", userId: "u1" }, user: { id: "u1", name: "Lena" } }),
  )
  fireEvent.click(retry)
  expect(await screen.findByRole("switch")).toBeInTheDocument()
  expect(screen.queryByText("account.checkFailed")).not.toBeInTheDocument()
})
