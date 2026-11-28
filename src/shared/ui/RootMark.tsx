import { useTranslation } from "react-i18next";

import { InfoTip } from "./InfoTip";

/** Marks a choice that only works with root access on the phone. */
export function RootMark() {
  const { t } = useTranslation();
  return (
    <InfoTip text={t("root.mark")}>
      <span aria-label={t("root.mark")} className="ml-1.5 text-base font-medium text-neon">
        #
      </span>
    </InfoTip>
  );
}
