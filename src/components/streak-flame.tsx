import { useId } from "react"
import { cn } from "@/utils/styles/utils"

/**
 * The study streak's flame, the website's (apps/www progress/streak-flame.tsx): lit while a
 * streak is going, an unlit outline at zero. Decorative; the number beside it carries the meaning.
 */
export function StreakFlame({ lit, className }: { lit: boolean; className?: string }) {
  // Gradient ids go into url(#…), where React's id punctuation would not parse.
  const id = `flame${useId().replace(/[^\w-]/g, "")}`
  const bodyGradient = `${id}-body`
  const coreGradient = `${id}-core`

  return (
    <div aria-hidden="true" className={cn("relative", className)}>
      {lit && (
        <div className="absolute inset-x-[10%] top-[30%] bottom-0 rounded-full bg-streak/45 blur-lg" />
      )}
      <svg viewBox="0 0 48 64" className="relative size-full overflow-visible">
        <defs>
          <linearGradient id={bodyGradient} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor="var(--color-streak-ember)" />
            <stop offset="0.6" stopColor="var(--color-streak)" />
          </linearGradient>
          <linearGradient id={coreGradient} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor="var(--color-streak)" />
            <stop offset="0.75" stopColor="var(--color-streak-core)" />
          </linearGradient>
        </defs>
        <path
          d="M24 2C26.5 10.5 33 15.5 38 22C43 29 46 35.5 46 43C46 55 36.5 63 24 63C11.5 63 2 55 2 43C2 35.5 5.5 29.5 10.5 25C10.5 31 13 35 16.5 36.5C15.5 25 18 12 24 2Z"
          fill={lit ? `url(#${bodyGradient})` : "currentColor"}
          fillOpacity={lit ? 1 : 0.16}
        />
        {lit && (
          <path
            d="M25 30C27 36 33 39.5 33 47C33 53.5 29 58 24 58C19 58 15 54 15 48.5C15 44.5 17 41.5 19.5 40C19.5 43.5 21 45.5 23 46C22 40 22.5 35 25 30Z"
            fill={`url(#${coreGradient})`}
          />
        )}
      </svg>
    </div>
  )
}
