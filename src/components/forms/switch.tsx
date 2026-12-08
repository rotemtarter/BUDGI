import type * as React from "react";

// On/off switch: a checkbox with role="switch", so it works with the keyboard
// and screen readers
export function Switch({
  describedBy,
  ...props
}: React.ComponentProps<"input"> & { describedBy?: string }) {
  return (
    <span className="relative inline-flex shrink-0">
      <input
        type="checkbox"
        role="switch"
        aria-describedby={describedBy}
        className="peer h-6 w-11 cursor-pointer appearance-none rounded-full bg-brand-gray outline-none transition-colors checked:bg-primary focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
        {...props}
      />
      <span
        aria-hidden
        className="pointer-events-none absolute top-0.5 right-0.5 size-5 rounded-full bg-white shadow transition-transform peer-checked:-translate-x-5"
      />
    </span>
  );
}
