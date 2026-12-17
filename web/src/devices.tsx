import { useQuery } from "@tanstack/react-query";
import { LoaderCircle, MonitorSmartphone, Smartphone, Laptop } from "lucide-react";
import { api, errorCode, type Device } from "./api";
import { client } from "./client";
import { errorText, formatDate, pair, t } from "./i18n";
import { Button, Dialog, notifyError, openDialog } from "./ui";

/** Navigateurs qui ont donné le code : on peut en déconnecter un seul. */
export const showDevices = () => openDialog((close) => <DevicesDialog close={close} />);

const browsers: [RegExp, string][] = [[/Edg/, "Edge"], [/OPR|Opera/, "Opera"], [/SamsungBrowser/, "Samsung Internet"], [/Firefox|FxiOS/, "Firefox"], [/Chrome|CriOS/, "Chrome"], [/Safari/, "Safari"]];
const systems: [RegExp, string][] = [[/iPhone/, "iPhone"], [/iPad/, "iPad"], [/Android/, "Android"], [/Windows/, "Windows"], [/Mac OS X|Macintosh/, "macOS"], [/CrOS/, "ChromeOS"], [/Linux|X11/, "Linux"]];

/** « Firefox sur Windows », d'après ce que le navigateur dit de lui-même. */
function deviceName(agent: string) {
  const find = (list: [RegExp, string][]) => list.find(([test]) => test.test(agent))?.[1];
  const [browser, system] = [find(browsers), find(systems)];
  return browser && system ? t("devices.on", { browser, system }) : (browser ?? system ?? t("devices.unknown"));
}

function DevicesDialog({ close }: { close: () => void }) {
  const devices = useQuery({ queryKey: ["devices"], queryFn: () => api<Device[]>("devices"), gcTime: 0 });
  const forget = (d: Device) =>
    void api(`devices/${d.id}`, { method: "DELETE" }).then(() => client.invalidateQueries({ queryKey: [d.current ? "session" : "devices"] }), notifyError);
  return (
    <Dialog title={t("devices.title")} icon={MonitorSmartphone} size="lg" close={close}>
      {devices.isPending ? (
        <LoaderCircle className="mx-auto my-8 size-8 animate-spin text-accent" />
      ) : !devices.data ? (
        <p role="alert" className="text-sm text-danger">{errorText(errorCode(devices.error))}</p>
      ) : (
        <>
          <ul>
            {devices.data.map((d) => {
              const name = deviceName(d.agent);
              const Icon = /iPhone|iPad|Android/.test(d.agent) ? Smartphone : Laptop;
              return (
                <li key={d.id} className="flex items-center gap-3 border-line py-3 not-first:border-t">
                  <Icon className="size-5 shrink-0 text-soft" />
                  <span className="min-w-0 flex-1 text-sm">
                    <span className="block truncate font-medium">{name}</span>
                    <span className="block truncate text-xs text-soft">{d.current ? t("devices.current") : t("devices.seen", { date: formatDate(d.seen) })}</span>
                  </span>
                  <Button aria-label={pair(t("devices.forget"), name)} className="py-1.5!" onClick={() => forget(d)}>{t("devices.forget")}</Button>
                </li>
              );
            })}
          </ul>
          <p className="mt-3 text-xs text-soft">{t("devices.help")}</p>
        </>
      )}
    </Dialog>
  );
}
