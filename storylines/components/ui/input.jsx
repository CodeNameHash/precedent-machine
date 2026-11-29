// @ts-nocheck — vendored shadcn/ui primitive (copied from merger-trace-flow)
import * as React from "react"

import { cn } from "@/lib/utils"

const Input = /** @type {any} */ (React.forwardRef(({ className, type, ...props }, ref) => {
  return (
    (<input
      type={type}
      className={cn(
        "flex h-9 w-full rounded-md border border-line bg-transparent px-3 py-1 text-base shadow-sm transition-colors file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-ink placeholder:text-inkLight focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink disabled:cursor-not-allowed disabled:opacity-50 md:text-sm",
        className
      )}
      ref={ref}
      {...props} />)
  );
}))
Input.displayName = "Input"

export { Input }
