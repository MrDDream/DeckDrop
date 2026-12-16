import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { LoaderCircle, WifiOff } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { api, ApiError, errorCode, type Session } from "./api";
import { inBrowser } from "./client";
import { errorText, t } from "./i18n";
import { Logo, Wordmark } from "./Logo";
import { useSettings } from "./settings";
import { Button, input, Overlays } from "./ui";
import { Workspace } from "./Workspace";

// Le jeton du QR code ne sert qu'une fois : on le retire aussitôt de l'adresse.
const token = /^#connexion=([\w-]+)$/.exec(location.hash)?.[1];
if (token) history.replaceState(history.state, "", "/");
let restored = 0;
let tokenLogin: Promise<unknown> | undefined;

export function App() {
  useSettings(); // un changement de langue réécrit toute la page
  const client = useQueryClient();
  const [tokenError, setTokenError] = useState<string>();
  const [checking, setChecking] = useState(!!token);

  useEffect(() => {
    if (!token) return;
    tokenLogin ??= api("login", { method: "POST", json: { token } });
    tokenLogin.catch((e) => setTokenError(errorCode(e))).finally(() => setChecking(false));
  }, []);

  const session = useQuery({
    queryKey: ["session"],
    queryFn: () => api<Session>("session"),
    enabled: !checking,
    // Surveillance légère, plus rapide quand le Deck ne répond plus.
    refetchInterval: (q) => (q.state.status === "error" ? 3000 : 15000),
  });

  // Une session expirée en cours d'usage ramène à l'écran de connexion.
  useEffect(
    () =>
      client.getQueryCache().subscribe((event) => {
        const e = event.query.state.error;
        if (event.type === "updated" && event.action.type === "error" && e instanceof ApiError && e.code === "login") {
          void client.invalidateQueries({ queryKey: ["session"] });
        }
        // Le Deck a redémarré : les serveurs gardés par ce navigateur lui sont rendus.
        if (event.type === "updated" && event.action.type === "error" && e instanceof ApiError && e.code === "unknown_remote" && inBrowser() && Date.now() - restored > 5000) {
          restored = Date.now();
          const { queryKey } = event.query;
          void client.refetchQueries({ queryKey: ["remotes"] }).then(() => client.invalidateQueries({ queryKey }));
        }
      }),
    [client],
  );

  if (checking || session.isPending) {
    return (
      <Centered>
        <LoaderCircle className="size-8 animate-spin text-accent" />
      </Centered>
    );
  }
  if (!session.data) return <Offline />;
  if (!session.data.authorized) return <Login initialError={tokenError} />;
  return (
    <>
      {session.isError && <Offline banner />}
      <Workspace session={session.data} />
      <Overlays />
    </>
  );
}

const Centered = ({ children }: { children: React.ReactNode }) => (
  <main className="flex min-h-dvh flex-col items-center justify-center p-6 text-center">{children}</main>
);

function Offline({ banner = false }) {
  if (banner) {
    return (
      <div role="alert" className="fixed inset-x-3 top-3 z-50 mx-auto flex max-w-md items-center gap-3 rounded-xl border border-warn/50 bg-panel p-3 shadow-xl">
        <WifiOff className="size-5 shrink-0 text-warn" />
        <p className="text-sm">
          <b>{t("offline.title")}</b>
          <br />
          {t("offline.help")}
        </p>
      </div>
    );
  }
  return (
    <Centered>
      <WifiOff className="mb-4 size-12 text-warn" />
      <h1 className="text-xl font-semibold">{t("offline.title")}</h1>
      <p className="mt-2 max-w-sm text-soft">{t("offline.help")}</p>
    </Centered>
  );
}

function Login({ initialError }: { initialError?: string }) {
  const client = useQueryClient();
  const [password, setPassword] = useState("");
  const login = useMutation({
    mutationFn: () => api("login", { method: "POST", json: { password } }),
    onSuccess: () => client.invalidateQueries(),
  });
  const error = login.isError ? errorCode(login.error) : login.isIdle ? initialError : undefined;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (password) login.mutate();
  };
  return (
    <Centered>
      <form onSubmit={submit} className="w-full max-w-sm rounded-card border border-line bg-panel p-7 text-left shadow-2xl">
        <div className="mb-6 flex flex-col items-center gap-3">
          <Logo className="h-20" />
          <Wordmark className="h-5" />
          <p className="text-[10px] font-medium uppercase tracking-[0.35em] text-soft">Fast file transfer</p>
        </div>
        <h1 className="text-xl font-semibold">{t("login.title")}</h1>
        <p className="mt-2 text-sm text-soft">{t("login.help")}</p>
        <label className="mt-5 block text-sm font-medium" htmlFor="password">
          {t("login.password")}
        </label>
        <input
          id="password"
          type="password"
          autoFocus
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className={`mt-2 ${input}`}
        />
        {error && (
          <p role="alert" className="mt-3 text-sm text-danger">
            {errorText(error)}
          </p>
        )}
        <Button type="submit" tone="accent" disabled={!password || login.isPending} className="mt-5 w-full py-3">
          {t("login.submit")}
        </Button>
      </form>
    </Centered>
  );
}
