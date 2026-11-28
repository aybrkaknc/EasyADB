import { useState } from "react";
import { useTranslation } from "react-i18next";

import { commands, type WirelessPhone_Serialize as WirelessPhone } from "../../bindings";
import { quiet } from "../../shared/hooks/quiet";
import { useFeedback } from "../../shared/hooks/useFeedback";
import { Button } from "../../shared/ui/Button";
import { Field, FilterChips, Input } from "../../shared/ui/Controls";
import { InfoTip } from "../../shared/ui/InfoTip";
import { Panel } from "../../shared/ui/Panel";
import { SubHeading } from "../../shared/ui/SubHeading";
import { QrPairing } from "./QrPairing";
import { ADDRESS, useBusy, useDiscovery, useRefresh } from "./shared";

const nameOf = (phone: WirelessPhone) => phone.model ?? phone.name ?? phone.key;

function CodeForm({ found }: { found: string | null }) {
  const { t } = useTranslation();
  const feedback = useFeedback();
  const refresh = useRefresh();
  const { busy, wrap } = useBusy();
  // `null` follows the address the phone announces.
  const [typed, setTyped] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const address = typed ?? found ?? "";
  const pair = () =>
    wrap(async () => {
      quiet("*");
      try {
        const connected = await commands.wirelessPair(address.trim(), code.trim());
        feedback.success(t(connected ? "debugging.code.connected" : "debugging.code.paired"));
        setCode("");
        setTyped(null);
      } catch (error) {
        feedback.failure(error);
      }
      refresh();
    });
  return (
    <div className="flex max-w-md flex-col gap-4">
      <p className="text-white/80">{t("debugging.code.intro")}</p>
      <Field label={t("debugging.code.address")}>
        <Input
          value={address}
          onChange={(e) => setTyped(e.target.value)}
          placeholder="192.168.1.23:37000"
        />
      </Field>
      <Field label={t("debugging.code.code")}>
        <Input
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="123456"
          inputMode="numeric"
        />
      </Field>
      <Button
        onClick={() => void pair()}
        disabled={busy || !ADDRESS.test(address.trim()) || !code.trim()}
      >
        {t("debugging.code.pair")}
      </Button>
    </div>
  );
}

function IpForm() {
  const { t } = useTranslation();
  const feedback = useFeedback();
  const refresh = useRefresh();
  const { busy, wrap } = useBusy();
  const [address, setAddress] = useState("");
  const connect = () =>
    wrap(async () => {
      quiet("*");
      try {
        await commands.wirelessConnect(address.trim());
        feedback.success(t("debugging.ip.done", { address: address.trim() }));
      } catch (error) {
        feedback.failure(error);
      }
      refresh();
    });
  return (
    <div className="flex max-w-md flex-col gap-4">
      <p className="text-white/80">{t("debugging.ip.intro")}</p>
      <Field label={t("debugging.ip.address")}>
        <Input
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          placeholder="192.168.1.23:5555"
        />
      </Field>
      <Button onClick={() => void connect()} disabled={busy || !ADDRESS.test(address.trim())}>
        {t("debugging.ip.connect")}
      </Button>
    </div>
  );
}

const WAYS = ["qr", "code", "ip"] as const;

export function WirelessTab() {
  const { t } = useTranslation();
  const discovery = useDiscovery();
  const [way, setWay] = useState<(typeof WAYS)[number]>("qr");
  const [forced, setForced] = useState(false);
  // Decided by the first answer, so that the code stays while a phone connects to it.
  const [initial, setInitial] = useState<string | null>(null);
  if (discovery.data && initial === null) {
    const connected = discovery.data.phones.find((p) => p.connected.length > 0);
    setInitial(connected ? nameOf(connected) : "");
  }
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <Panel>
        <SubHeading level="section">{t("debugging.wireless.pairNew")}</SubHeading>
        <div className="mb-4">
          <FilterChips
            value={way}
            options={WAYS.map((value) => ({ value, label: t(`debugging.wireless.way.${value}`) }))}
            onChange={setWay}
          />
        </div>
        {way === "qr" &&
          (initial === null ? null : initial && !forced ? (
            <div className="flex items-start">
              <InfoTip text={t("debugging.qr.already", { name: initial })}>
                <Button variant="warn" size="sm" onClick={() => setForced(true)}>
                  {t("debugging.qr.show")}
                </Button>
              </InfoTip>
            </div>
          ) : (
            <QrPairing />
          ))}
        {way === "code" && <CodeForm found={discovery.data?.codePairing ?? null} />}
        {way === "ip" && <IpForm />}
      </Panel>
    </div>
  );
}
