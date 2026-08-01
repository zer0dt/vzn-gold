"use client"

import type * as React from "react"
import { ThemeProvider as NextThemesProvider } from "next-themes"

/**
 * next-themes injects a blocking <script> for FOUC prevention. React 19 / Next 16
 * warn when a Client Component renders a <script>. On the client pass
 * type="application/json" so React won't treat it as an executable script tag;
 * during SSR leave scriptProps unset so the real inline theme script still runs.
 */
export function ThemeProvider({
  children,
  ...props
}: React.ComponentProps<typeof NextThemesProvider>) {
  const scriptProps =
    typeof window === "undefined"
      ? undefined
      : ({ type: "application/json" } as const)

  return (
    <NextThemesProvider {...props} scriptProps={scriptProps}>
      {children}
    </NextThemesProvider>
  )
}
