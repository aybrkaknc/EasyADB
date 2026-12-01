import type { TFunction } from "i18next";

import { commands, type DeviceEntry } from "../../bindings";
import { reportOutcomes, runJob } from "../../shared/jobs/store";

export const KINDS = ["messages", "calls", "wallpaper"] as const;
export type PhoneChoice = (typeof KINDS)[number] | "system";

export const phoneLabel = (t: TFunction, choice: string) =>
  t(choice === "system" ? "backup.phoneData.system" : `phone.kind.${choice}`);

// The phone names the backups it makes, so the choice an outcome belongs to is in its id:
// "<time>/calls", "<time>/system.json", or "calls_<time>" from before.
const kindOf = (id: string) => (id.split("/").pop() ?? id).split(/[_. ]/)[0] ?? id;

/** Asks the phone for the chosen backups. Returns the copies that arrived on this PC. */
export async function runPhoneData(
  t: TFunction,
  device: DeviceEntry,
  choices: PhoneChoice[],
  batch: string,
  retry: (keys: string[]) => void,
) {
  const outcomes = await runJob({
    kind: "phoneData",
    serial: device.serial,
    device: device.model ?? device.serial,
    items: choices.map((c) => ({ key: c, name: phoneLabel(t, c) })),
    run: ({ taskId }) =>
      commands.startPhoneJob(
        taskId,
        device.serial,
        choices.filter((c): c is (typeof KINDS)[number] => c !== "system"),
        choices.includes("system"),
        batch,
      ),
    report: (list) => reportOutcomes(list).map((r) => ({ ...r, key: kindOf(r.key) })),
    retry,
  });
  if (!outcomes) return null;
  // The system snapshot is a single file, so only folders can be removed from the phone.
  return outcomes
    .filter((o) => !o.error && !o.id.endsWith(".json"))
    .map((o) => ({ id: o.id, name: phoneLabel(t, kindOf(o.id)), bytes: null }));
}
