import { Bug, ChevronDown, Smartphone, Usb } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { useTranslation } from "react-i18next";

import type { DeviceEntry } from "../../bindings";
import { useDevices } from "../../shared/hooks/useDevices";
import { cn } from "../../shared/lib/cn";
import { useAppStore } from "../store";
import { RootBadge } from "./RootBadge";

function KindIcon({ device }: { device: DeviceEntry }) {
  const Icon = device.kind === "wifi" ? Bug : device.kind === "usb" ? Usb : Smartphone;
  return <Icon className="size-4 shrink-0 text-white/60" aria-hidden />;
}

function name(device: DeviceEntry) {
  return device.model ?? device.serial;
}

export function DeviceSelector() {
  const { t } = useTranslation();
  const { devices, selected } = useDevices();
  const setSerial = useAppStore((s) => s.setSerial);
  const setModule = useAppStore((s) => s.setModule);

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger
        aria-label={t("devices.select")}
        className="flex h-8 max-w-72 items-center gap-2 px-3  transition-colors hover:bg-neon/10"
      >
        {selected ? (
          <>
            <KindIcon device={selected} />
            <RootBadge device={selected} />
            <span className="truncate">{name(selected)}</span>
            {selected.state !== "device" && (
              <span className="label shrink-0">{t(`devices.state.${selected.state}`)}</span>
            )}
          </>
        ) : (
          <span className="text-white/50">{t("devices.none")}</span>
        )}
        <ChevronDown className="size-3.5 shrink-0 text-white/50" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={6}
          className="z-50 min-w-72 border border-neon/40 bg-panel p-1  shadow-xl"
        >
          {devices.length === 0 && (
            <div className="px-3 py-2 text-white/50">{t("devices.none")}</div>
          )}
          {devices.map((device) => (
            <DropdownMenu.Item
              key={device.serial}
              onSelect={() => {
                setSerial(device.serial);
                setModule("device");
              }}
              className={cn(
                "flex cursor-pointer items-center gap-2 px-3 py-2 outline-none data-[highlighted]:bg-neon/10",
                device.serial === selected?.serial && "text-neon",
              )}
            >
              <KindIcon device={device} />
              <RootBadge device={device} />
              <span className="flex-1 truncate">{name(device)}</span>
              <span className="label">{t(`devices.kind.${device.kind}`)}</span>
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
