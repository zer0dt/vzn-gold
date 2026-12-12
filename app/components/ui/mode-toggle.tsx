"use client"

import React, { forwardRef } from "react"
import { Moon, Sun } from "lucide-react"
import { useTheme } from "next-themes"

import { Button } from "@/app/components/ui/button"
import { cn } from "@/app/lib/utils"

export const ModeToggle = forwardRef<
  HTMLButtonElement,
  React.ComponentPropsWithoutRef<typeof Button>
>(({ className, variant = "outline", ...props }, ref) => {
  const { resolvedTheme, setTheme } = useTheme()

  return (
    <Button
      ref={ref}
      variant={variant}
      size="icon"
      onClick={() => setTheme(resolvedTheme === "light" ? "dark" : "light")}
      type="button"
      className={cn(
        variant === "outline" &&
          "vzn-control rounded-full focus:ring-2 focus:ring-amber-400/45 focus:ring-offset-0 text-foreground hover:text-foreground",
        className,
      )}
      {...props}
    >
      <Sun className="h-[1.2rem] w-[1.2rem] rotate-0 scale-100 transition-all dark:-rotate-90 dark:scale-0" />
      <Moon className="absolute h-[1.2rem] w-[1.2rem] rotate-90 scale-0 transition-all dark:rotate-0 dark:scale-100" />
      <span className="sr-only">Toggle theme</span>
    </Button>
  )
});

ModeToggle.displayName = "ModeToggle";