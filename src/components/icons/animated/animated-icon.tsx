import type { ComponentProps } from "react"
import type { AnimatedIconDef } from "./engine"
import { useEffect, useRef } from "react"
import { playOnRestOrActivation } from "./triggers"

type IconSvgProps = Omit<ComponentProps<"svg">, "children"> & { icon: AnimatedIconDef }

/** An icon definition drawn still, sized like an Iconify icon (1em). */
export function IconSvg({ icon, ...props }: IconSvgProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      width="1em"
      height="1em"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      {Object.entries<readonly string[]>(icon.parts).map(([part, paths]) => (
        <g key={part} data-part={part} data-accent={icon.accent?.includes(part) || undefined}>
          {paths.map((d) => (
            <path key={d} d={d} />
          ))}
        </g>
      ))}
    </svg>
  )
}

/**
 * An icon that plays its motion through the link or button it sits in: when the pointer comes
 * to rest on it, when it gets keyboard focus and when it becomes active. See `triggers.ts`.
 */
export function AnimatedIcon({ icon, ...props }: Omit<IconSvgProps, "ref">) {
  const ref = useRef<SVGSVGElement>(null)

  useEffect(() => {
    const svg = ref.current
    const control = svg?.closest<HTMLElement>("a, button")
    if (!svg || !control) return undefined
    return playOnRestOrActivation(control, svg, icon)
  }, [icon])

  return <IconSvg ref={ref} icon={icon} {...props} />
}
