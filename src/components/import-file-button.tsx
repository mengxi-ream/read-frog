import type * as React from "react"
import { IconFileImport } from "@tabler/icons-react"
import { useRef } from "react"
import { Button } from "@/components/ui/base-ui/button"

/**
 * The button opens the file picker itself, without a <label> in it: on a phone its touch area lies
 * over what is inside it, and a key pressed on it never gets to a label.
 */
export function ImportFileButton({
  accept,
  onFile,
  children,
  ...props
}: Omit<React.ComponentProps<typeof Button>, "onClick"> & {
  accept: string
  onFile: (file: File) => void
}) {
  const inputRef = useRef<HTMLInputElement>(null)

  return (
    <>
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0]
          // So that the same file can be picked again.
          event.target.value = ""
          if (file) onFile(file)
        }}
      />
      <Button variant="outline" {...props} onClick={() => inputRef.current?.click()}>
        <IconFileImport />
        {children}
      </Button>
    </>
  )
}
