import {
  Bug,
  Gauge,
  Info,
  Monitor,
  ScrollText,
  Settings as SettingsIcon,
  Smartphone,
  Terminal,
  Usb,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { useAppStore } from "../../app/store";
import { useDevices } from "../../shared/hooks/useDevices";
import { PlainPanels } from "../../shared/ui/Panel";
import { ModuleHeader } from "../../shared/ui/ModuleHeader";
import { SectionNav } from "../../shared/ui/SectionNav";
import { LogcatTab } from "../logcat/LogcatView";
import { PcTab } from "../debugging/PcTab";
import { PhoneSettingsTab } from "../debugging/PhoneSettingsTab";
import { UsbTab } from "../debugging/UsbTab";
import { WirelessTab } from "../debugging/WirelessTab";
import { TerminalTab } from "../terminal/TerminalView";
import {
  AboutSection,
  AppSection,
  AutoConnect,
  SpeedSection,
  DiagnosticsSection,
  PhonesSection,
} from "./Sections";

/** Every entry of the list. The app's own settings come first, then the tools. */
const SECTIONS = {
  app: [SettingsIcon, AppSection],
  phones: [Smartphone, PhonesSection],
  speed: [Gauge, SpeedSection],
  about: [Info, AboutAndDiagnostics],
} as const;

type SectionId = keyof typeof SECTIONS | "usb" | "wireless" | "settings" | "pc" | "terminal" | "logcat";

/** Diagnostics are part of About: the logs and the file log switch sit above the app's own information. */
function AboutAndDiagnostics() {
  return (
    <>
      <DiagnosticsSection />
      <AboutSection />
    </>
  );
}

/** These fill the page themselves, without the padding of the other sections. */
const TOOL_PANES: SectionId[] = ["terminal", "logcat"];

const TOOL_ICONS = {
  usb: Usb,
  wireless: Bug,
  settings: Smartphone,
  pc: Monitor,
  terminal: Terminal,
  logcat: ScrollText,
} as const;

/** The list is the same whichever tab the store asked for; the tabs are only entry points. */
function entryFor(tab: string, usb: boolean): SectionId {
  if (tab === "debugging") return usb ? "usb" : "wireless";
  if (tab === "terminal" || tab === "logcat") return tab;
  return "app";
}

export function SettingsView() {
  const { t } = useTranslation();
  const tab = useAppStore((s) => s.settingsTab);
  const active = useAppStore((s) => s.module === "settings");
  const { selected, isLoading } = useDevices();
  const usb = selected?.kind === "usb";
  const [section, setSection] = useState<SectionId | null>(null);
  const [seenTab, setSeenTab] = useState(tab);
  // A tab asked for while the page is open moves to its entry; each visit starts at the entry of the tab.
  if (seenTab !== tab) {
    setSeenTab(tab);
    setSection(entryFor(tab, usb));
  }
  if ((!active || section === null) && !isLoading) {
    const next = entryFor(tab, usb);
    if (section !== next) setSection(next);
  }
  // The terminal and logcat stay mounted once they have been opened.
  const [visited, setVisited] = useState<Set<SectionId>>(new Set());
  if (section !== null && !visited.has(section) && (section === "terminal" || section === "logcat")) {
    setVisited(new Set(visited).add(section));
  }
  if (section === null) return null;

  const group = {
    general: t("settings.sections.groups.general"),
    debugging: t("settings.sections.groups.debugging"),
    tools: t("settings.sections.groups.tools"),
  };
  const tone = {
    general: "text-neon",
    debugging: "text-blue-400",
    tools: "text-yellow-400",
  };
  const entries: {
    id: SectionId;
    icon: typeof Usb;
    label: string;
    group?: string;
    groupTone?: string;
    solo?: boolean;
  }[] = [
    ...(["app", "phones"] as const).map((id) => ({
      id,
      icon: SECTIONS[id][0],
      label: t(`settings.sections.${id}`),
      group: group.general,
      groupTone: tone.general,
    })),

    ...(["usb", "wireless", "pc"] as const).map((id) => ({
      id,
      icon: TOOL_ICONS[id],
      label: t(`debugging.tabs.${id}`),
      group: group.debugging,
      groupTone: tone.debugging,
    })),
    { id: "settings", icon: TOOL_ICONS.settings, label: t("debugging.tabs.settings"), group: group.tools, groupTone: tone.tools },
    { id: "terminal", icon: TOOL_ICONS.terminal, label: t("settings.tabs.terminal"), group: group.tools, groupTone: tone.tools },
    { id: "logcat", icon: TOOL_ICONS.logcat, label: t("settings.tabs.logcat"), group: group.tools, groupTone: tone.tools },
    { id: "speed", icon: SECTIONS.speed[0], label: t("settings.sections.speed"), group: group.tools, groupTone: tone.tools },
    { id: "about", icon: SECTIONS.about[0], label: t("settings.sections.about"), solo: true },
  ];

  const current = section;
  const Section = current in SECTIONS ? SECTIONS[current as keyof typeof SECTIONS][1] : null;

  return (
    <>
      <ModuleHeader icon={SettingsIcon} title={t("modules.settings.title")} />
      <PlainPanels>
        <SectionNav
          split
          label={t("settings.sections.label")}
          sections={entries}
          value={current}
          onChange={setSection}
        >
          {!TOOL_PANES.includes(current) && (
            <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-auto p-6">
              {Section && <Section />}
              {current === "usb" && <UsbTab onPairNeeded={() => setSection("wireless")} />}
              {current === "wireless" && (
                <>
                  <AutoConnect />
                  <WirelessTab />
                </>
              )}
              {current === "settings" && <PhoneSettingsTab />}
              {current === "pc" && <PcTab />}
            </div>
          )}
          {/* Kept mounted once opened, so that history and a running command or log survive. */}
          {visited.has("terminal") && (
            <div className={current === "terminal" ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
              <TerminalTab active={current === "terminal"} />
            </div>
          )}
          {visited.has("logcat") && (
            <div className={current === "logcat" ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
              <LogcatTab />
            </div>
          )}
        </SectionNav>
      </PlainPanels>
    </>
  );
}
