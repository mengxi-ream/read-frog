import { atom } from "jotai"

/**
 * The server's last answer in this browser to whether the account may use manga translation
 * (utils/manga/access.ts). A page reads it before its first render, so that what the answer shows
 * is there from the start.
 */
export const lastMangaAccessAtom = atom(false)
