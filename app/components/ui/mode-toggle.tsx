"use client"

import React, { forwardRef } from "react"
import { MoonIcon, SunIcon } from "@radix-ui/react-icons"
import { useTheme } from "next-themes"

import { Button } from "@/app/components/ui/button"
import { cn } from "@/app/lib/utils"

export const ModeToggle = forwardRef<
  HTMLButtonElement,
  React.ComponentPropsWithoutRef<typeof Button>
>(({ className, variant = "outline", ...props }, ref) => {
  const { theme, setTheme } = useTheme()

  return (
    <Button
      ref={ref}
      variant={variant}
      size="icon"
      onClick={() => setTheme(theme === "light" ? "dark" : "light")}
      type="button"
      className={cn(
        variant === "outline" &&
          "rounded-full border border-border/80 dark:border-border/70 bg-card hover:bg-card/85 hover:border-amber-500/60 shadow-sm dark:shadow-none transition-colors",
        className,
      )}
      {...props}
    >
      <SunIcon className="h-[1.2rem] w-[1.2rem] rotate-0 scale-100 transition-all dark:-rotate-90 dark:scale-0" />
      <MoonIcon className="absolute h-[1.2rem] w-[1.2rem] rotate-90 scale-0 transition-all dark:rotate-0 dark:scale-100" />
      <span className="sr-only">Toggle theme</span>
    </Button>
  )
});

ModeToggle.displayName = "ModeToggle";