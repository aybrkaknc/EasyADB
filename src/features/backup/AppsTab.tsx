import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { Database, FolderOpen, Package, PackageSearch } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Virtuoso } from "react-virtuoso";

import { type AppInfo, type AppSize, commands, type DeviceEntry } from "../../bindings";
import { useRoot } from "../../shared/hooks/useRoot";
import { useSelection } from "../../shared/hooks/useSelection";
import { reportOutcomes, runJob } from "../../shared/jobs/store";
import { cn } from "../../shared/lib/cn";
import { appName, formatBytes } from "../../shared/lib/format";
import { Button } from "../../shared/ui/Button";
import { Checkbox, FilterChips, Input } from "../../shared/ui/Controls";
import { EmptyState, Spinner } from "../../shared/ui/Feedback";
import { Panel } from "../../shared/ui/Panel";
import { InfoTip } from "../../shared/ui/InfoTip";
import { RootMark } from "../../shared/ui/RootMark";
import { RootStatus } from "./RootStatus";
import { PhoneDataTab } from "./PhoneDataTab";

type Filter = "user" | "system" | "all";

function BackupOptionsPanel({
  value,
  onChange,
  root,
  totals,
}: {
  value: { obb: boolean; data: boolean; external: boolean };
  onChange: (v: Partial<typeof value>) => void;
  root: ReturnType<typeof useRoot>;
  /** What the selected apps hold, per part; null when none is selected. */
  totals: { obb: number; data: number; external: number } | null;
}) {
  const { t } = useTranslation();
  const size = (bytes: number | undefined, tone: string) =>
    totals && (bytes ?? 0) > 0 ? (
      <span className={`ml-auto  tabular-nums ${tone}`}>{formatBytes(bytes ?? 0)}</span>
    ) : null;
  return (
    <Panel title={t("backup.options.title")}>
      <div className="flex flex-col gap-2.5">
        <Checkbox
          checked={value.obb}
          onChange={(obb) => onChange({ obb })}
          label={
            <span className="flex w-full items-center gap-2">
              <InfoTip text={t("backup.options.obbHint")}>
                <span className="inline-flex items-center gap-1.5 ">
                  <Package className="size-4 text-blue-400" />
                  {t("backup.options.obb")}
                </span>
              </InfoTip>
              {size(totals?.obb, "text-blue-400")}
            </span>
          }
        />
        <Checkbox
          checked={value.data && root.isRoot}
          onChange={(data) => onChange({ data })}
          disabled={!root.isRoot}
          label={
            <span className="flex w-full items-center gap-2">
              <InfoTip text={t("backup.options.dataHint")}>
                <span className="inline-flex items-center gap-1.5 ">
                  <Database className="size-4 text-yellow-400" />
                  {t("backup.options.data")}
                </span>
              </InfoTip>
              <RootMark />
              {size(totals?.data, "text-yellow-400")}
            </span>
          }
        />
        <Checkbox
          checked={value.external && root.isRoot}
          onChange={(external) => onChange({ external })}
          disabled={!root.isRoot}
          label={
            <span className="flex w-full items-center gap-2">
              <InfoTip text={t("backup.options.externalHint")}>
                <span className="inline-flex items-center gap-1.5 ">
                  <FolderOpen className="size-4 text-green-400" />
                  {t("backup.options.external")}
                </span>
              </InfoTip>
              <RootMark />
              {size(totals?.external, "text-green-400")}
            </span>
          }
        />
        <RootStatus root={root} />
      </div>
    </Panel>
  );
}

export function AppsTab({ device, onDone }: { device: DeviceEntry; onDone: () => void }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const selection = useSelection();
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");
  const [options, setOptions] = useState({ obb: true, data: false, external: false });
  const root = useRoot(device.serial);

  const apps = useQuery({
    queryKey: ["apps", device.serial],
    queryFn: () => commands.listDeviceApps(device.serial),
  });
  const installed = useMemo(() => (apps.data ?? []).filter((a) => a.installed), [apps.data]);
  const iconPackages = useMemo(() => installed.map((a) => a.package), [installed]);
  // The names show at once; the icons come when the phone's copies are on the PC.
  const iconQuery = useQuery({
    queryKey: ["appIcons", device.serial, iconPackages],
    queryFn: () => commands.loadAppIcons(device.serial, iconPackages),
    enabled: iconPackages.length > 0,
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  });
  const icons = useMemo(
    () =>
      new Map(
        (iconQuery.data ?? []).flatMap((i) => (i.icon ? [[i.package, i.icon] as const] : [])),
      ),
    [iconQuery.data],
  );
  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    return installed.filter(
      (app) =>
        (filter === "all" || (filter === "system") === app.system) &&
        (!term || app.package.includes(term) || appName(app).toLowerCase().includes(term)),
    );
  }, [installed, filter, search]);

  // Sizes of the installed apps, in groups, so that each row says what a backup of it holds.
  const sizeGroups = useMemo(() => {
    const packages = installed.map((a) => a.package);
    return Array.from({ length: Math.ceil(packages.length / 40) }, (_, i) =>
      packages.slice(i * 40, i * 40 + 40),
    );
  }, [installed]);
  const sizeQueries = useQueries({
    queries: sizeGroups.map((group) => ({
      queryKey: ["appSizesAll", device.serial, group],
      queryFn: () => commands.getAppSizes(device.serial, group),
      staleTime: Number.POSITIVE_INFINITY,
      retry: false,
    })),
  });
  const sizeOf = useMemo(
    () => new Map(sizeQueries.flatMap((q) => q.data ?? []).map((s) => [s.package, s] as const)),
    [sizeQueries],
  );
  const partsOf = (size: AppSize | undefined) =>
    [
      { key: "obb", name: t("backup.options.obb"), bytes: size?.obbBytes ?? 0, tone: "text-blue-400" },
      { key: "data", name: t("backup.options.data"), bytes: size?.dataBytes ?? 0, tone: "text-yellow-400" },
      {
        key: "external",
        name: t("backup.options.external"),
        bytes: size?.externalBytes ?? 0,
        tone: "text-green-400",
      },
    ].filter((part) => part.bytes > 0);

  const selectedIds = [...selection.ids].sort();
  const picked = selectedIds.map((pkg) => sizeOf.get(pkg));
  const totals =
    selectedIds.length > 0
      ? {
          obb: picked.reduce((sum, size) => sum + (size?.obbBytes ?? 0), 0),
          data: picked.reduce((sum, size) => sum + (size?.dataBytes ?? 0), 0),
          external: picked.reduce((sum, size) => sum + (size?.externalBytes ?? 0), 0),
        }
      : null;
  const sizes = useQuery({
    queryKey: ["sizes", device.serial, selectedIds],
    queryFn: () => commands.getAppSizes(device.serial, selectedIds),
    enabled: selectedIds.length > 0 && selectedIds.length <= 400,
  });
  const estimate = (sizes.data ?? []).reduce(
    (sum, s) => sum + (s.apkBytes ?? 0) + (options.obb ? (s.obbBytes ?? 0) : 0),
    0,
  );
  const allVisible = visible.length > 0 && visible.every((a) => selection.has(a.package));

  const start = async (packages: string[]) => {
    const name = (pkg: string) =>
      appName(installed.find((a) => a.package === pkg) ?? { package: pkg });
    const outcomes = await runJob({
      kind: "app",
      serial: device.serial,
      device: device.model ?? device.serial,
      items: packages.map((pkg) => ({ key: pkg, name: name(pkg) })),
      parts: [
        "apk",
        ...(options.obb ? ["obb"] : []),
        ...(options.data && root.isRoot ? ["data"] : []),
        ...(options.external && root.isRoot ? ["external"] : []),
      ],
      run: ({ taskId }) =>
        commands.startBackup(taskId, device.serial, packages, {
          includeObb: options.obb,
          includeData: options.data && root.isRoot,
          includeExternal: options.external && root.isRoot,
        }),
      report: (list) =>
        list.map((o) => {
          const [line] = reportOutcomes([{ id: o.package, error: o.error }], name);
          if (o.error?.code === "skipped") {
            return { key: o.package, state: "skipped", note: t("job.note.skipped") };
          }
          return !o.error && o.dataSkipped
            ? { key: o.package, state: "warning", note: t("job.note.dataSkipped") }
            : { key: o.package, state: line?.state ?? "done", note: line?.note };
        }),
      retry: (keys) => void start(keys),
    });
    if (!outcomes) return;
    selection.clear();
    void client.invalidateQueries({ queryKey: ["backups"] });
    if (outcomes.every((o) => !o.error)) onDone();
  };

  const count = (f: Filter) =>
    installed.filter((a) => f === "all" || (f === "system") === a.system).length;

  return (
    <div className="flex min-h-0 flex-1">
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex flex-wrap items-center gap-3 px-6 py-3">
          <FilterChips
            equal
            value={filter}
            onChange={setFilter}
            options={(["all", "user", "system"] as Filter[]).map((f) => ({
              value: f,
              label: t(`backup.filter.${f}`),
              count: count(f),
            }))}
          />
          <div className="ml-auto flex items-center gap-3">
            <Input
              data-search
              className="w-64"
              placeholder={t("backup.search")}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <Checkbox
              checked={allVisible}
              onChange={(on) =>
                selection.setAll(
                  visible.map((a) => a.package),
                  on,
                )
              }
              label={t("common.selectAll")}
            />
            {selection.count > 0 && (
              <span className="whitespace-nowrap text-white/70">
                {t("common.selected", { count: selection.count })}
              </span>
            )}
          </div>
        </div>
        {apps.isLoading ? (
          <div className="p-6">
            <Spinner label={t("common.loading")} />
          </div>
        ) : visible.length === 0 ? (
          <EmptyState icon={PackageSearch} text={t("backup.empty")} />
        ) : (
          <Virtuoso
            className="flex-1"
            data={visible}
            computeItemKey={(_, app) => app.package}
            itemContent={(_, app: AppInfo) => (
              <div
                onClick={() => selection.toggle(app.package)}
                className={cn(
                  "mx-6 flex cursor-pointer items-center gap-3 border-b border-white/5 px-2 py-2 hover:bg-neon/5",
                  selection.has(app.package) && "bg-neon/10",
                )}
              >
                <Checkbox
                  checked={selection.has(app.package)}
                  onChange={() => selection.toggle(app.package)}
                />
                {icons.get(app.package) ? (
                  <img src={icons.get(app.package)} alt="" className="size-8 shrink-0" />
                ) : (
                  <span className="size-8 shrink-0" />
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-white">{appName(app)}</p>
                  <p className="truncate text-white/40">{app.package}</p>
                </div>
                <div className="flex shrink-0 flex-col items-end  tabular-nums">
                  {partsOf(sizeOf.get(app.package)).map((part) => (
                    <span key={part.key} className={part.tone}>
                      {part.name} {formatBytes(part.bytes)}
                    </span>
                  ))}
                </div>
                {app.system && <span className="label">{t("backup.filter.system")}</span>}
              </div>
            )}
          />
        )}
      </div>
      <aside className="flex w-80 shrink-0 flex-col gap-4 overflow-auto border-l border-line p-4">
        <BackupOptionsPanel
          value={options}
          onChange={(patch) => setOptions((o) => ({ ...o, ...patch }))}
          root={root}
          totals={totals}
        />
        <div className="flex flex-col gap-2  text-white/70">
          {selection.count > 0 && (
            <span>
              {t("backup.estimate", { size: sizes.isFetching ? "..." : formatBytes(estimate) })}
            </span>
          )}
          {filter !== "user" && <span className="text-warn/80">{t("backup.systemHint")}</span>}
        </div>
        <Button onClick={() => void start(selectedIds)} disabled={selection.count === 0}>
          {t("backup.start", { count: selection.count })}
        </Button>
        <div className="mt-auto">
          <PhoneDataTab device={device} />
        </div>
      </aside>
    </div>
  );
}
