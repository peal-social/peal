import { useTranslations } from "next-intl";
import { buttonVariants } from "peal-ui/components/button";
import {
  SettingsRow,
  SettingsRowControl,
  SettingsRowDescription,
  SettingsRowLabel,
  SettingsRowText,
} from "peal-ui/components/settings";

/** Where the server hands the person a copy of their data, through the app's own origin. */
export const exportPath = "/api/me/export";

// The right of access: a JSON file of what this server keeps of the
// person's account (`GET /api/me/export`), saved by the browser. Only the
// person in their own session gets one: staff acting as them are refused
// by the server, so the row offers nothing to them.
export const ExportDataRow = ({
  inPerson,
}: {
  /** Whether the session is the person's own, not staff acting as them. */
  readonly inPerson: boolean;
}) => {
  const t = useTranslations("AccountSettings.export");

  return (
    <SettingsRow>
      <SettingsRowText>
        <SettingsRowLabel>{t("label")}</SettingsRowLabel>
        <SettingsRowDescription>{t("description")}</SettingsRowDescription>
      </SettingsRowText>
      {inPerson ? (
        <SettingsRowControl>
          <a
            href={exportPath}
            download
            className={buttonVariants({ variant: "outline" })}
          >
            {t("download")}
          </a>
        </SettingsRowControl>
      ) : null}
    </SettingsRow>
  );
};
