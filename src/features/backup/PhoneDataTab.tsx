import { useTranslation } from "react-i18next";

import type { PhoneCounts } from "../../bindings";
import { Checkbox } from "../../shared/ui/Controls";
import { Panel } from "../../shared/ui/Panel";
import { RootMark } from "../../shared/ui/RootMark";
import { KINDS, type PhoneChoice, phoneLabel } from "./phoneData";

/**
 * Backups that only the phone can make, because they need EasyADB's root access: messages,
 * call logs, wallpapers and system settings. The choice is made here; the backup starts with
 * the button of the apps.
 */
export function PhoneDataTab({
  chosen,
  onToggle,
  ready,
  missing,
  counts,
}: {
  chosen: PhoneChoice[];
  onToggle: (choice: PhoneChoice) => void;
  ready: boolean;
  /** The phone has no EasyADB yet, so nothing can be chosen. */
  missing: boolean;
  /** What the phone holds now; undefined until it answers. */
  counts?: PhoneCounts;
}) {
  const { t } = useTranslation();
  const countOf = (choice: PhoneChoice) =>
    choice === "messages" || choice === "calls" ? counts?.[choice] : undefined;
  return (
    <Panel title={t("backup.phoneData.title")}>
      <div className="flex flex-col gap-2.5">
        {[...KINDS, "system" as const].map((choice) => (
          <Checkbox
            key={choice}
            checked={chosen.includes(choice)}
            onChange={() => onToggle(choice)}
            disabled={!ready}
            label={
              <span className="flex w-full items-center gap-2">
                {phoneLabel(t, choice)}
                <RootMark />
                {countOf(choice) != null && (
                  <span className="ml-auto tabular-nums text-white/70">{countOf(choice)}</span>
                )}
              </span>
            }
          />
        ))}
      </div>
      {missing && <p className="mt-3  text-warn/90">{t("backup.phoneData.missing")}</p>}
    </Panel>
  );
}
