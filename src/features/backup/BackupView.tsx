import { useTranslation } from "react-i18next";

import { MODULE_ICONS } from "../../app/modules";
import { useAppStore } from "../../app/store";
import { DeviceGuard } from "../../shared/ui/DeviceGuard";
import { ModuleHeader } from "../../shared/ui/ModuleHeader";
import { AppsTab } from "./AppsTab";

export function BackupView() {
  const { t } = useTranslation();
  // Once a backup is made, its list is in the restore module.
  const setModule = useAppStore((s) => s.setModule);
  return (
    <>
      <ModuleHeader icon={MODULE_ICONS.backup} title={t("modules.backup.title")} />
      <div className="relative flex min-h-0 flex-1">
        <DeviceGuard>
          {(device) => (
            <AppsTab key={device.serial} device={device} onDone={() => setModule("restore")} />
          )}
        </DeviceGuard>
      </div>
    </>
  );
}
