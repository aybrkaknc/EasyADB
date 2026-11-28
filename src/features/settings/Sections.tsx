import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getVersion } from "@tauri-apps/api/app";
import { open } from "@tauri-apps/plugin-dialog";
import { FolderOpen, RotateCcw } from "lucide-react";
import { useTranslation } from "react-i18next";

import { commands } from "../../bindings";
import { useDevices } from "../../shared/hooks/useDevices";
import { useFeedback } from "../../shared/hooks/useFeedback";
import { type Settings, useSaveSettings, useSettings } from "../../shared/hooks/useSettings";
import { Button } from "../../shared/ui/Button";
import { FilterChips, Switch } from "../../shared/ui/Controls";
import { InfoTip } from "../../shared/ui/InfoTip";
import { Panel } from "../../shared/ui/Panel";
import { SubHeading } from "../../shared/ui/SubHeading";
import { AuthorizedComputers } from "../debugging/PhoneSettingsTab";
import { SpeedTest } from "./SpeedTest";

type Toggle = {
  [K in keyof Settings]: Settings[K] extends boolean ? K : never;
}[keyof Settings];

function useUpdate() {
  const settings = useSettings();
  const save = useSaveSettings();
  const feedback = useFeedback();
  const update = (patch: Partial<Settings>) => {
    save.mutate({ ...settings, ...patch }, { onError: (error) => feedback.failure(error) });
  };
  return { settings, update };
}

function Toggles({ toggles }: { toggles: [Toggle, string][] }) {
  const { t } = useTranslation();
  const { settings, update } = useUpdate();
  return (
    <div className="flex flex-col divide-y divide-white/5">
      {toggles.map(([key, label]) => (
        <Switch
          key={key}
          checked={settings[key]}
          onChange={(value) => update({ [key]: value })}
          label={t(label)}
        />
      ))}
    </div>
  );
}

export function AppSection() {
  const { t } = useTranslation();
  const { settings, update } = useUpdate();
  return (
    <Panel>
      <div className="flex flex-wrap items-center justify-between gap-3 pb-2 ">
        <span>{t("settings.language")}</span>
        <FilterChips
          value={settings.language ?? "system"}
          options={[
            { value: "system", label: t("settings.system") },
            { value: "en", label: "English", lang: "en" },
            { value: "tr", label: "Türkçe", lang: "tr" },
          ]}
          onChange={(value) => update({ language: value === "system" ? null : value })}
        />
      </div>
      <BackupFolder />
      <Toggles
        toggles={[
          ["closeToTray", "settings.closeToTray"],
          ["notifications", "settings.notifications"],
          ["sound", "settings.sound"],
          ["confirmDestructive", "settings.confirm"],
          ["verifyHashOnRestore", "settings.verifyHash"],
        ]}
      />
    </Panel>
  );
}

/** Where backups are kept: one row of the application settings. */
function BackupFolder() {
  const { t } = useTranslation();
  const { settings, update } = useUpdate();
  const backupRoot = useQuery({
    queryKey: ["backupRoot", settings.backupDir],
    queryFn: () => commands.getBackupRoot(),
  });
  const chooseBackupDir = async () => {
    const dir = await open({ directory: true });
    if (dir) update({ backupDir: dir });
  };
  return (
    <div className="flex items-center gap-3 py-1.5">
      <span className="shrink-0">{t("settings.backupDir")}</span>
      <span className="min-w-0 flex-1 truncate text-right text-white/80" title={backupRoot.data}>
        {backupRoot.data ?? "-"}
      </span>
      <Button variant="ghost" size="sm" onClick={() => void chooseBackupDir()}>
        {t("settings.change")}
      </Button>
      {backupRoot.data && (
        <Button variant="ghost" size="sm" onClick={() => void commands.revealPath(backupRoot.data)}>
          <FolderOpen className="size-3.5" />
          {t("common.openFolder")}
        </Button>
      )}
      <InfoTip text={t("settings.reset")}>
        <Button
          variant="ghost"
          size="sm"
          aria-label={t("settings.reset")}
          onClick={() => update({ backupDir: null })}
          disabled={!settings.backupDir}
        >
          <RotateCcw className="size-3.5" aria-hidden />
        </Button>
      </InfoTip>
    </div>
  );
}

function PhoneList({
  phones,
  name,
  action,
  onAction,
}: {
  phones: string[];
  name: (serial: string) => string;
  action: string;
  onAction: (serial: string) => void;
}) {
  return (
    <ul className="flex flex-col divide-y divide-white/5 ">
      {phones.map((serial) => (
        <li key={serial} className="flex items-center justify-between gap-3 py-1.5">
          <span className="truncate font-mono text-white/80">{name(serial)}</span>
          <Button variant="ghost" size="sm" onClick={() => onAction(serial)}>
            {action}
          </Button>
        </li>
      ))}
    </ul>
  );
}

export function PhonesSection() {
  const { t } = useTranslation();
  const feedback = useFeedback();
  const client = useQueryClient();
  const { devices } = useDevices();
  const known = useQuery({ queryKey: ["discovery"], queryFn: () => commands.wirelessDiscover() });
  const trusted = useQuery({
    queryKey: ["trustedPhones"],
    queryFn: () => commands.listTrustedPhones(),
  });
  const never = useQuery({
    queryKey: ["neverAskPhones"],
    queryFn: () => commands.listNeverAskPhones(),
  });
  /** The model of a phone seen now or remembered, next to its serial. */
  const name = (serial: string) => {
    const model =
      devices.find((d) => d.phone === serial && d.model)?.model ??
      known.data?.phones.find((p) => p.key === serial)?.model;
    return model ? `${model} · ${serial}` : serial;
  };
  const askAgain = (phone: string) => {
    void commands
      .neverAskPhone(phone, false)
      .then(() => client.invalidateQueries({ queryKey: ["neverAskPhones"] }))
      .catch(feedback.failure);
  };
  const forget = (phone: string) => {
    void commands
      .forgetTrustedPhone(phone)
      .then(() => client.invalidateQueries({ queryKey: ["trustedPhones"] }))
      .catch(feedback.failure);
  };
  return (
    <>
    <Panel>
      <SubHeading level="section">
        <InfoTip text={t("settings.trusted.hint")}>{t("settings.trusted.title")}</InfoTip>
      </SubHeading>
      {trusted.data?.length ? (
        <PhoneList
          phones={trusted.data}
          name={name}
          action={t("settings.trusted.forget")}
          onAction={forget}
        />
      ) : (
        <p className="text-white/50">{t("settings.trusted.empty")}</p>
      )}
      {never.data && never.data.length > 0 && (
        <>
          <div className="mt-4">
            <SubHeading level="sub">{t("settings.trusted.neverTitle")}</SubHeading>
          </div>
          <PhoneList
            phones={never.data}
            name={name}
            action={t("settings.trusted.askAgain")}
            onAction={askAgain}
          />
        </>
      )}
    </Panel>
    <AuthorizedComputers />
    </>
  );
}

/** Connects the paired phones once they show up on the network. Shown with the wireless tools. */
export function AutoConnect() {
  return (
    <Panel>
      <Toggles toggles={[["autoConnect", "settings.autoConnect"]]} />
    </Panel>
  );
}

/** The transfer speed test, between this PC and the phone. */
export function SpeedSection() {
  return (
    <Panel>
      <SpeedTest />
    </Panel>
  );
}

export function DiagnosticsSection() {
  const { t } = useTranslation();
  const feedback = useFeedback();
  return (
    <Panel>
      <Toggles toggles={[["fileLogging", "settings.fileLogging"]]} />
      <Button
        variant="ghost"
        className="mt-3"
        onClick={() => void commands.openLogDir().catch(feedback.failure)}
      >
        {t("settings.openLogs")}
      </Button>
    </Panel>
  );
}

export function AboutSection() {
  const { t } = useTranslation();
  const version = useQuery({ queryKey: ["version"], queryFn: getVersion, staleTime: Infinity });
  return (
    <Panel>
      <div className="flex flex-col gap-1.5  text-white/80">
        <p className="text-neon">{t("settings.about.version", { version: version.data ?? "-" })}</p>
        <p>{t("settings.about.license")}</p>
        <p>{t("settings.about.credits")}</p>
      </div>
    </Panel>
  );
}
