import type { LucideIcon } from "lucide-react";
import { Fragment, type ReactNode } from "react";

import { cn } from "../lib/cn";

/**
 * A list of sections with the selected one beside it. `split` gives the list the full height on the
 * left, with a hairline between it and the section, which takes the rest of the width.
 */
export function SectionNav<T extends string>({
  label,
  sections,
  value,
  onChange,
  children,
  split = false,
}: {
  label: string;
  sections: { id: T; icon: LucideIcon; label: string; group?: string; groupTone?: string; solo?: boolean }[];
  value: T;
  onChange: (value: T) => void;
  children: ReactNode;
  split?: boolean;
}) {
  if (split) {
    const shown = sections.filter((section) => !section.solo);
    const pinned = sections.filter((section) => section.solo);
    const row = ({ id, icon: Icon, label: name, group, groupTone }: (typeof sections)[number]) => {
      const index = sections.findIndex((section) => section.id === id);
      return (
        <Fragment key={id}>
          {group && group !== sections[index - 1]?.group && index > 0 && <div className="h-5" />}
          {group && group !== sections[index - 1]?.group && (
            <p
              className={cn(
                "px-5 pt-5 pb-1.5 text-sm font-bold tracking-widest uppercase",
                groupTone ?? "text-white/60",
              )}
            >
              {group}
            </p>
          )}
          <button
            type="button"
            aria-current={id === value ? "true" : undefined}
            onClick={() => onChange(id)}
            className={cn(
              "flex items-center gap-3 border-b border-white/10 px-5 py-3.5 text-left text-sm transition-colors",
              id === value ? "bg-neon/15 text-neon" : "text-white/60 hover:bg-white/5 hover:text-white",
            )}
          >
            <Icon className="size-4 shrink-0" aria-hidden />
            {name}
          </button>
        </Fragment>
      );
    };
    return (
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <nav
          aria-label={label}
          className="flex min-h-0 shrink-0 flex-col border-white/15 lg:w-60 lg:border-r"
        >
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">{shown.map(row)}</div>
          {/* A section without a sub-list is its own heading; it stays at the bottom of the list. */}
          {pinned.map(({ id, icon: Icon, label: name, groupTone }) => (
            <Fragment key={id}>
              <div className="h-5" />
              <button
                type="button"
                aria-current={id === value ? "true" : undefined}
                onClick={() => onChange(id)}
                className={cn(
                  "flex items-center gap-3 border-b border-white/10 px-5 py-3.5 text-left text-sm font-bold tracking-widest uppercase",
                  groupTone ?? "text-white/60",
                  id === value ? "bg-white/10" : "hover:bg-white/5",
                )}
              >
                <Icon className="size-4 shrink-0" aria-hidden />
                {name}
              </button>
            </Fragment>
          ))}
        </nav>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">{children}</div>
      </div>
    );
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto p-6 lg:flex-row lg:items-start lg:gap-10">
      <nav
        aria-label={label}
        className="flex shrink-0 flex-row flex-wrap gap-1 lg:w-44 lg:flex-col"
      >
        {sections.map(({ id, icon: Icon, label: name }) => (
          <button
            key={id}
            type="button"
            aria-current={id === value ? "true" : undefined}
            onClick={() => onChange(id)}
            className={cn(
              "flex items-center gap-2 border px-3 py-2 text-left text-[13px] tracking-widest uppercase transition-colors",
              id === value
                ? "border-neon bg-neon/15 text-neon"
                : "border-white/15 text-white/60 hover:text-white",
            )}
          >
            <Icon className="size-3.5 shrink-0" aria-hidden />
            {name}
          </button>
        ))}
      </nav>
      <div className="w-full max-w-3xl min-w-0">{children}</div>
    </div>
  );
}
