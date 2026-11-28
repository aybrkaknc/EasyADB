import type { ReactNode } from "react";
import { Tooltip } from "radix-ui";

/** Shows a short explanation when the pointer rests on the children. */
export function InfoTip({ text, children }: { text: string; children: ReactNode }) {
  return (
    <Tooltip.Provider delayDuration={300}>
      <Tooltip.Root>
        <Tooltip.Trigger asChild>
          <span>{children}</span>
        </Tooltip.Trigger>
        <Tooltip.Portal>
          <Tooltip.Content
            side="top"
            sideOffset={6}
            className="z-50 max-w-72 border border-neon/40 bg-panel px-2.5 py-2 text-[13px] leading-relaxed text-white/80"
          >
            {text}
          </Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
    </Tooltip.Provider>
  );
}
