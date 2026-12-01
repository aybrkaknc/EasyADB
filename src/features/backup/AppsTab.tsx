import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { Database, FolderOpen, Image, Lock, Package, PackageSearch } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Virtuoso } from "react-virtuoso";

import { type AppInfo, type AppSize, commands, type DeviceEntry } from "../../bindings";
import { useRoot } from "../../shared/hooks/useRoot";
import { useSelection } from "../../shared/hooks/useSelection";
import { reportOutcomes, runJob, useIdle } from "../../shared/jobs/store";
import { cn } from "../../shared/lib/cn";
import { appName, formatBytes } from "../../shared/lib/format";
import { Button } from "../../shared/ui/Button";
import { Checkbox, FilterChips, Input } from "../../shared/ui/Controls";
import { EmptyState, Spinner } from "../../shared/ui/Feedback";
import { Panel } from "../../shared/ui/Panel";
import { InfoTip } from "../../shared/ui/InfoTip";
import { RootMark } from "../../shared/ui/RootMark";
import { batchName } from "./batch";
import { PhoneCopiesDialog, type PhoneCopy } from "./PhoneCopiesDialog";
import { RootStatus } from "./RootStatus";
import { PhoneDataTab } from "./PhoneDataTab";
import { type PhoneChoice, runPhoneData } from "./phoneData";

type Filter = "user" | "system" | "all";

/** The parts of an app backup besides the APKs, as the panel and the rows list them. */
const PARTS = [
  { key: "data", bytes: "dataBytes", icon: Database, tone: "text-yellow-400", root: true },
  { key: "external", bytes: "externalBytes", icon: FolderOpen, tone: "text-green-400", root: true },
  { key: "obb", bytes: "obbBytes", icon: Package, tone: "text-blue-400", root: false },
  { key: "media", bytes: "mediaBytes", icon: Image, tone: "text-pink-400", root: true },
] as const;

type Options = Record<(typeof PARTS)[number]["key"], boolean>;

function BackupOptionsPanel({
  value,
  onChange,
  root,
  totals,
}: {
  value: Options;
  onChange: (v: Partial<Options>) => void;
  root: ReturnType<typeof useRoot>;
  /** What the selected apps hold, per part and for the APKs; null when none is selected. */
  totals: Record<keyof Options | "apk", number> | null;
}) {
  const { t } = useTranslation();
  return (
    <Panel title={t("backup.options.title")}>
      <div className="flex flex-col gap-2.5">
        <div className="flex items-center gap-2 text-white/70">
          <span className="flex size-4 shrink-0 items-center justify-center border border-neon/50 bg-neon">
            <Lock className="size-3 text-black" strokeWidth={3} />
          </span>
          {t("backup.options.apk")}
          {totals && totals.apk > 0 && (
            <span className="ml-auto tabular-nums">{formatBytes(totals.apk)}</span>
          )}
        </div>
        {PARTS.map(({ key, icon: Icon, tone, root: needsRoot }) => (
          <Checkbox
            key={key}
            checked={value[key] && (!needsRoot || root.isRoot)}
            onChange={(on) => onChange({ [key]: on })}
            disabled={needsRoot && !root.isRoot}
            label={
              <span className="flex w-full items-center gap-2">
                <InfoTip text={t(`backup.options.${key}Hint`)}>
                  <span className="inline-flex items-center gap-1.5 ">
                    <Icon className={`size-4 ${tone}`} />
                    {t(`backup.options.${key}`)}
                  </span>
                </InfoTip>
                {needsRoot && <RootMark />}
                {totals && totals[key] > 0 && (
                  <span className={`ml-auto  tabular-nums ${tone}`}>
                    {formatBytes(totals[key])}
                  </span>
                )}
              </span>
            }
          />
        ))}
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
  const [options, setOptions] = useState<Options>({
    data: true,
    external: false,
    obb: false,
    media: false,
  });
  const root = useRoot(device.serial);
  const idle = useIdle();
  const [phoneChosen, setPhoneChosen] = useState<PhoneChoice[]>([]);
  const [copies, setCopies] = useState<PhoneCopy[]>([]);
  const details = useQuery({
    queryKey: ["deviceDetails", device.serial],
    queryFn: () => commands.getDeviceDetails(device.serial),
    retry: false,
  });
  const phoneReady = details.data?.easyAndroid === true;
  const counts = useQuery({
    queryKey: ["phoneCounts", device.serial],
    queryFn: () => commands.phoneCounts(device.serial),
    enabled: phoneReady,
    retry: false,
  });
  const togglePhone = (choice: PhoneChoice) =>
    setPhoneChosen((list) =>
      list.includes(choice) ? list.filter((c) => c !== choice) : [...list, choice],
    );
  // A part that needs root is left out without it, whatever its box said before.
  const chosen = Object.fromEntries(
    PARTS.map((p) => [p.key, options[p.key] && (!p.root || root.isRoot)]),
  ) as Options;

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
      {
        key: "apk",
        name: t("backup.options.apk"),
        bytes: size?.apkBytes ?? 0,
        tone: "text-white/70",
      },
      ...PARTS.map((p) => ({
        key: p.key,
        name: t(`backup.options.${p.key}`),
        bytes: size?.[p.bytes] ?? 0,
        tone: p.tone,
      })),
    ].filter((part) => part.bytes > 0);

  const selectedIds = [...selection.ids].sort();
  const picked = selectedIds.map((pkg) => sizeOf.get(pkg));
  const totals =
    selectedIds.length > 0
      ? (Object.fromEntries([
          ["apk", picked.reduce((sum, size) => sum + (size?.apkBytes ?? 0), 0)],
          ...PARTS.map((p) => [
            p.key,
            picked.reduce((sum, size) => sum + (size?.[p.bytes] ?? 0), 0),
          ]),
        ]) as Record<keyof Options | "apk", number>)
      : null;
  const sizes = useQuery({
    queryKey: ["sizes", device.serial, selectedIds],
    queryFn: () => commands.getAppSizes(device.serial, selectedIds),
    enabled: selectedIds.length > 0 && selectedIds.length <= 400,
  });
  const estimate = (sizes.data ?? []).reduce(
    (sum, size) =>
      PARTS.reduce(
        (total, p) => total + (chosen[p.key] ? (size[p.bytes] ?? 0) : 0),
        sum + (size.apkBytes ?? 0),
      ),
    0,
  );
  const allVisible = visible.length > 0 && visible.every((a) => selection.has(a.package));

  const start = async (chosenPackages: string[], batch: string) => {
    // The smallest apps first; an app whose size is not known yet goes last.
    const sizeOfApp = (pkg: string) => {
      const s = sizeOf.get(pkg);
      if (!s) return Number.POSITIVE_INFINITY;
      return PARTS.reduce(
        (sum, p) => sum + (chosen[p.key] ? (s[p.bytes] ?? 0) : 0),
        s.apkBytes ?? 0,
      );
    };
    const packages = [...chosenPackages].sort((a, b) => {
      const x = sizeOfApp(a);
      const y = sizeOfApp(b);
      return x === y ? 0 : x < y ? -1 : 1;
    });
    const name = (pkg: string) =>
      appName(installed.find((a) => a.package === pkg) ?? { package: pkg });
    const outcomes = await runJob({
      kind: "app",
      serial: device.serial,
      device: device.model ?? device.serial,
      items: packages.map((pkg) => ({ key: pkg, name: name(pkg) })),
      // In the order the backup copies them.
      parts: ["apk", ...(["obb", "data", "external", "media"] as const).filter((p) => chosen[p])],
      run: ({ taskId }) =>
        commands.startBackup(
          taskId,
          device.serial,
          packages,
          {
            includeObb: chosen.obb,
            includeData: chosen.data,
            includeExternal: chosen.external,
            includeMedia: chosen.media,
          },
          batch,
        ),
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
      // What is tried again belongs to the same press.
      retry: (keys) => void start(keys, batch),
    });
    if (!outcomes) return;
    selection.clear();
    void client.invalidateQueries({ queryKey: ["backups"] });
    if (outcomes.every((o) => !o.error)) onDone();
  };

  // The phone's data goes after the apps, with the same button.
  const startPhone = async (choices: PhoneChoice[], batch: string) => {
    const arrived = await runPhoneData(t, device, choices, batch, (keys) => {
      void startPhone(
        choices.filter((c) => keys.includes(c)),
        batch,
      );
    });
    if (!arrived) return;
    setPhoneChosen([]);
    for (const key of ["fileSets", "systemBackups", "phoneBackups"]) {
      void client.invalidateQueries({ queryKey: [key] });
    }
    setCopies(arrived);
  };

  const active = selection.count > 0 || phoneChosen.length > 0;
  const startAll = async () => {
    // One folder for everything that this press starts.
    const batch = batchName(new Date());
    if (selectedIds.length > 0) await start(selectedIds, batch);
    if (phoneChosen.length > 0 && phoneReady) await startPhone(phoneChosen, batch);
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
        <PhoneDataTab
          chosen={phoneChosen}
          onToggle={togglePhone}
          ready={phoneReady}
          missing={!phoneReady && !details.isLoading}
          counts={counts.data}
        />
        <div className="mt-auto flex flex-col gap-2 text-white/70">
          {selection.count > 0 && (
            <span>
              {t("backup.estimate", { size: sizes.isFetching ? "..." : formatBytes(estimate) })}
            </span>
          )}
          {filter !== "user" && <span className="text-warn/80">{t("backup.systemHint")}</span>}
        </div>
        <Button
          onClick={() => void startAll()}
          disabled={!active}
          className={cn(
            "min-h-14 py-3 text-lg",
            active &&
              "border-neon bg-neon font-bold text-black shadow-[0_0_18px_#00ff41] ring-2 ring-neon hover:bg-neon hover:text-black",
          )}
        >
          {t("backup.go")}
        </Button>
      </aside>
      {copies.length > 0 && idle && (
        <PhoneCopiesDialog serial={device.serial} copies={copies} onClose={() => setCopies([])} />
      )}
    </div>
  );
}
