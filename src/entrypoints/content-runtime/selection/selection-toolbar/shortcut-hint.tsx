import { Kbd, KbdGroup } from "@/components/ui/base-ui/kbd"
import { formatHotkeyParts } from "@/utils/os"
import { isShortcutEmpty } from "@/utils/shortcut"

// A toolbar button's tooltip: its name, then its keys as key caps when it has
// a key. `parts` are the caps already made, for keys that aren't Read Frog's own.
export function ShortcutTooltipLabel({
  label,
  shortcut,
  parts,
}: {
  label: string
  shortcut?: string | undefined
  parts?: string[]
}) {
  const caps = parts ?? (isShortcutEmpty(shortcut) ? [] : formatHotkeyParts(shortcut!))
  if (caps.length === 0) {
    return label
  }

  return (
    <span className="inline-flex items-center gap-2">
      <span>{label}</span>
      <KbdGroup>
        {caps.map((part) => (
          <Kbd key={part}>{part}</Kbd>
        ))}
      </KbdGroup>
    </span>
  )
}
