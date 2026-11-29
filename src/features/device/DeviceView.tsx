import { useQuery } from "@tanstack/react-query";
import { LifeBuoy, PowerIcon, RefreshCw, Smartphone, TerminalSquare, Unplug } from "lucide-react";
import { useTranslation } from "react-i18next";

import { commands, type DeviceEntry, type RebootMode } from "../../bindings";
import { useConfirm } from "../../shared/hooks/useConfirm";
import { useFeedback } from "../../shared/hooks/useFeedback";
import { Button } from "../../shared/ui/Button";
import { DeviceGuard } from "../../shared/ui/DeviceGuard";
import { Spinner } from "../../shared/ui/Feedback";
import { ModuleHeader } from "../../shared/ui/ModuleHeader";
import { KeyValue, Panel, PlainPanels } from "../../shared/ui/Panel";
import { useDebugSettings } from "../debugging/shared";
import {
  HardwareSection,
  NetworkSection,
  PerformanceTiles,
  StorageSection,
} from "../performance/PerformanceView";

function DeviceInfo({ device }: { device: DeviceEntry }) {
  const { t } = useTranslation();
  const details = useQuery({
    queryKey: ["details", device.serial],
    queryFn: () => commands.getDeviceDetails(device.serial),
  });
  const d = details.data;
  if (details.isLoading) return <Spinner label={t("common.loading")} />;
  if (!d) return null;
  const locked =
    d.bootloaderLocked === null
      ? t("common.unknown")
      : t(d.bootloaderLocked ? "device.info.locked" : "device.info.unlocked");
  return (
    <KeyValue
      rows={[
        [t("device.info.model"), d.model],
        [t("device.info.manufacturer"), d.manufacturer],
        [t("device.info.android"), `${d.androidVersion} (SDK ${d.sdk})`],
        [t("device.info.build"), d.build],
        [t("device.info.abi"), d.abi],
        [t("device.info.root"), t(d.hasSu ? "device.info.found" : "device.info.notFound")],
        [
          t("device.info.easyAndroid"),
          t(d.easyAndroid ? "device.info.installed" : "device.info.notInstalled"),
        ],
        [t("device.info.bootloader"), locked],
        [t("device.info.verifiedBoot"), d.verifiedBoot],
        [t("device.info.selinux"), d.selinux],
      ]}
    />
  );
}

/** Restart and maintenance actions for the selected phone. */
function QuickActions({ device }: { device: DeviceEntry }) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const feedback = useFeedback();
  const { change } = useDebugSettings(device);
  const ready = device.state === "device";

  const reboot = async (mode: RebootMode, label: string) => {
    if (
      !(await confirm(
        t("device.reboot.confirm", { device: device.model ?? device.serial, mode: label }),
        false,
      ))
    )
      return;
    try {
      await commands.rebootDevice(device.serial, mode, device.state === "bootloader");
    } catch (error) {
      feedback.failure(error);
    }
  };
  const debugOff = async () => {
    if (!(await confirm(t("device.quick.debugOffConfirm"), true, true))) return;
    await change({ kind: "wireless", value: false });
    await change({ kind: "usb_debugging_off" });
  };
  const systemUi = async () => {
    try {
      await commands.restartSystemUi(device.serial);
    } catch (error) {
      feedback.failure(error);
    }
  };

  const actions = [
    {
      icon: PowerIcon,
      label: t("device.quick.reboot"),
      run: () => reboot("system", t("device.reboot.system")),
      disabled: false,
    },
    {
      icon: LifeBuoy,
      label: t("device.quick.recovery"),
      run: () => reboot("recovery", t("device.reboot.recovery")),
      disabled: false,
    },
    {
      icon: TerminalSquare,
      label: t("device.quick.fastboot"),
      run: () => reboot("bootloader", t("device.quick.fastboot")),
      disabled: false,
    },
    { icon: RefreshCw, label: t("device.quick.systemUi"), run: systemUi, disabled: !ready },
    {
      icon: Unplug,
      label: t("device.quick.debugOff"),
      run: debugOff,
      disabled: !ready,
      danger: true,
    },
  ];
  return (
    <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
      {actions.map(({ icon: Icon, label, run, disabled, danger }) => (
        <Button
          key={label}
          variant={danger ? "danger" : "ghost"}
          onClick={() => void run()}
          disabled={disabled}
          className="h-auto flex-col py-4"
        >
          <Icon className="size-5" />
          {label}
        </Button>
      ))}
    </div>
  );
}

function DeviceActions({ device }: { device: DeviceEntry }) {
  const { t } = useTranslation();
  return (
    <PlainPanels>
      <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-auto p-6">
        {device.state === "device" && (
          <>
            <PerformanceTiles serial={device.serial} />
            <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
              <Panel title={t("device.info.title")}>
                <DeviceInfo device={device} />
              </Panel>
              <Panel title={t("performance.hardware.title")}>
                <HardwareSection device={device} />
              </Panel>
              <div className="flex min-w-0 flex-col gap-6">
                <Panel title={t("performance.network.title")}>
                  <NetworkSection serial={device.serial} />
                </Panel>
                <Panel title={t("performance.storage")}>
                  <StorageSection serial={device.serial} />
                </Panel>
              </div>
            </div>
          </>
        )}
        <Panel title={t("device.quick.title")}>
          <QuickActions device={device} />
        </Panel>
      </div>
    </PlainPanels>
  );
}

export function DeviceView() {
  const { t } = useTranslation();
  return (
    <>
      <ModuleHeader icon={Smartphone} title={t("modules.device.title")} />
      <DeviceGuard allow={["device", "recovery", "sideload", "bootloader"]}>
        {(device) => <DeviceActions key={device.serial} device={device} />}
      </DeviceGuard>
    </>
  );
}
