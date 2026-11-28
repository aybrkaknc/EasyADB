import { useTranslation } from "react-i18next";

import type { DeviceEntry } from "../../bindings";
import { useRoot } from "../../shared/hooks/useRoot";
import { InfoTip } from "../../shared/ui/InfoTip";

/** Root status of a device as a `#`: green when root is granted, faded when not; checked once per device and cached. */
export function RootBadge({ device }: { device: DeviceEntry }) {
  const { t } = useTranslation();
  const root = useRoot(device.state === "device" ? device.serial : null);
  if (device.state !== "device") return null;

  const [key, color] = root.checking
    ? ["checking", "text-white/30"]
    : root.isRoot
      ? ["yes", "text-neon"]
      : ["no", "text-white/30"];
  const label = t(`titlebar.root.${key}`);
  return (
    <InfoTip text={label}>
      <span
        aria-label={label}
        role="img"
        className={`flex shrink-0 items-center font-mono text-base font-medium ${color}`}
      >
        #
      </span>
    </InfoTip>
  );
}
