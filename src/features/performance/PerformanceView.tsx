import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { commands, type DeviceEntry } from "../../bindings";
import { formatBytes, percent } from "../../shared/lib/format";
import { ProgressBar, Spinner } from "../../shared/ui/Feedback";
import { KeyValue } from "../../shared/ui/Panel";

const HISTORY = 60;

// Kept per device, so every query for the same device reads the same samples.
const histories = new Map<string, { cpu: number[]; ram: number[] }>();

async function fetchLive(serial: string) {
  const metrics = await commands.getLiveMetrics(serial);
  const total = metrics.memTotalKb ?? 0;
  const ram = percent(total - (metrics.memAvailableKb ?? 0), total);
  const prev = histories.get(serial) ?? { cpu: [], ram: [] };
  const history = {
    cpu: [...prev.cpu, metrics.cpuPercent ?? 0].slice(-HISTORY),
    ram: [...prev.ram, ram].slice(-HISTORY),
  };
  histories.set(serial, history);
  return { metrics, history };
}

function useLiveMetrics(serial: string) {
  return useQuery({
    queryKey: ["live", serial],
    queryFn: () => fetchLive(serial),
    refetchInterval: 2000,
  });
}

export function Sparkline({ values, max = 100 }: { values: number[]; max?: number }) {
  if (values.length < 2) return <div className="h-10" />;
  const points = values
    .map((v, i) => `${(i / (HISTORY - 1)) * 100},${40 - (Math.min(v, max) / max) * 38}`)
    .join(" ");
  return (
    <svg viewBox="0 0 100 40" preserveAspectRatio="none" className="h-10 w-full" aria-hidden>
      <polyline
        points={points}
        fill="none"
        stroke="currentColor"
        strokeWidth="1"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

function Tile({
  title,
  value,
  sub,
  bar,
  history,
}: {
  title: string;
  value: string;
  sub?: string;
  bar?: number | null;
  history?: number[];
}) {
  return (
    <div className="min-w-0">
      <p className="label">{title}</p>
      <p className="font-display text-2xl font-bold text-white tabular-nums">{value}</p>
      <p className="mt-1 h-4 truncate text-[13px] text-white/60">{sub ?? ""}</p>
      <div className="mt-2 flex h-10 items-center text-neon/70">
        {bar !== undefined && <ProgressBar value={bar} />}
        {history && <Sparkline values={history} />}
      </div>
    </div>
  );
}

/** Live CPU, RAM, battery and storage tiles for the top of the device page. */
export function PerformanceTiles({ serial }: { serial: string }) {
  const { t } = useTranslation();
  const live = useLiveMetrics(serial);
  const m = live.data?.metrics;
  if (!m || !live.data) return <Spinner label={t("common.loading")} />;
  const { history } = live.data;
  const memTotal = (m.memTotalKb ?? 0) * 1024;
  const ramUsed = memTotal - (m.memAvailableKb ?? 0) * 1024;
  const storageUsed = (m.storage?.usedKb ?? 0) * 1024;
  const storageTotal = (m.storage?.totalKb ?? 0) * 1024;
  const b = m.battery;
  return (
    <div className="grid grid-cols-2 gap-5 md:grid-cols-4">
      <Tile
        title={t("performance.cpu")}
        value={m.cpuPercent === null ? "-" : `${m.cpuPercent.toFixed(0)}%`}
        sub={
          m.loadAverage === null
            ? undefined
            : `${t("performance.load")} ${m.loadAverage.toFixed(2)}`
        }
        history={history.cpu}
      />
      <Tile
        title={t("performance.ram")}
        value={`${percent(ramUsed, memTotal).toFixed(0)}%`}
        sub={`${formatBytes(ramUsed)} / ${formatBytes(memTotal)}`}
        history={history.ram}
      />
      <Tile
        title={t("performance.battery")}
        value={b.level === null ? "-" : `${b.level}%`}
        sub={[
          t(`performance.batteryStatus.${b.status}`),
          b.temperatureC === null ? null : `${b.temperatureC.toFixed(1)} C`,
          b.voltageMv === null ? null : `${(b.voltageMv / 1000).toFixed(2)} V`,
        ]
          .filter(Boolean)
          .join(" | ")}
        bar={b.level}
      />
      <Tile
        title={t("performance.storage")}
        value={m.storage ? `${percent(storageUsed, storageTotal).toFixed(0)}%` : "-"}
        sub={m.storage ? `${formatBytes(storageUsed)} / ${formatBytes(storageTotal)}` : undefined}
        bar={m.storage ? percent(storageUsed, storageTotal) : null}
      />
    </div>
  );
}

export function HardwareSection({ device }: { device: DeviceEntry }) {
  const { t } = useTranslation();
  const hw = useQuery({
    queryKey: ["hardware", device.serial],
    queryFn: () => commands.getHardwareInfo(device.serial),
    staleTime: Infinity,
  });
  const d = hw.data?.device;
  if (!hw.data || !d) return <Spinner label={t("common.loading")} />;
  return (
    <KeyValue
      rows={[
        [t("performance.hardware.brand"), hw.data.brand],
        [t("device.info.model"), d.model],
        [t("performance.hardware.soc"), hw.data.soc],
        [t("performance.hardware.cores"), hw.data.cpuCores?.toString() ?? ""],
        [t("device.info.android"), `${d.androidVersion} (SDK ${d.sdk})`],
        [t("performance.hardware.kernel"), hw.data.kernel],
        [t("performance.hardware.resolution"), hw.data.resolution],
        [t("performance.hardware.density"), hw.data.density],
        [t("performance.hardware.ram"), formatBytes((hw.data.ramTotalKb ?? 0) * 1024)],
        [t("performance.hardware.storage"), formatBytes((hw.data.storageTotalKb ?? 0) * 1024)],
        [
          t("device.info.bootloader"),
          d.bootloaderLocked === null
            ? t("common.unknown")
            : t(d.bootloaderLocked ? "device.info.locked" : "device.info.unlocked"),
        ],
        [t("device.info.verifiedBoot"), d.verifiedBoot],
        [t("device.info.selinux"), d.selinux],
      ]}
    />
  );
}

export function NetworkSection({ serial }: { serial: string }) {
  const { t } = useTranslation();
  const net = useQuery({
    queryKey: ["network", serial],
    queryFn: () => commands.getNetworkInfo(serial),
    refetchInterval: 10000,
  });
  if (!net.data?.wifiIp) {
    return <p className="text-white/50">{t("performance.network.offline")}</p>;
  }
  return (
    <KeyValue
      rows={[
        [t("performance.network.ip"), net.data.wifiIp],
        [t("performance.network.ssid"), net.data.ssid ?? "-"],
        [t("performance.network.rssi"), net.data.rssi === null ? "-" : `${net.data.rssi} dBm`],
        [
          t("performance.network.speed"),
          net.data.linkSpeedMbps === null ? "-" : `${net.data.linkSpeedMbps} Mbps`,
        ],
        [
          t("performance.network.frequency"),
          net.data.frequencyMhz === null ? "-" : `${net.data.frequencyMhz} MHz`,
        ],
      ]}
    />
  );
}

export function StorageSection({ serial }: { serial: string }) {
  const { t } = useTranslation();
  const live = useLiveMetrics(serial);
  if (!live.data) return <Spinner label={t("common.loading")} />;
  const s = live.data.metrics.storage;
  if (!s) return <p className="text-white/50">{t("performance.noStorage")}</p>;
  const total = (s.totalKb ?? 0) * 1024;
  const used = (s.usedKb ?? 0) * 1024;
  return (
    <KeyValue
      rows={[
        [t("performance.hardware.storage"), formatBytes(total)],
        [t("performance.used"), formatBytes(used)],
        [t("performance.free"), formatBytes(total - used)],
      ]}
    />
  );
}
