import type { ReactNode } from "react"
import { Navigate } from "react-router"
import { useMangaAccess } from "@/hooks/use-manga-access"

/** For an account the server doesn't let use manga translation, its pages lead to the settings home. */
export function MangaAccessGate({ children }: { children: ReactNode }) {
  const { allowed, isPending } = useMangaAccess()
  if (allowed) return children
  return isPending ? null : <Navigate to="/" replace />
}
