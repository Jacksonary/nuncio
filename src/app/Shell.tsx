/**
 * Application shell: custom title strip, collapsible navigation pane with the
 * active module's sidebar, bottom module switcher / connectivity indicator,
 * settings flyout, global toasts and first-run onboarding.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { isTauri } from "@tauri-apps/api/core";
import {
  Add24Regular,
  ArrowSync16Regular,
  Navigation24Regular,
  Settings24Regular,
  WifiOff20Regular,
} from "@fluentui/react-icons";
import { AddAccountDialog, SettingsPanel } from "@/modules/settings";
import {
  Button,
  IconButton,
  ModuleSyncDot,
  SidePanel,
  Tooltip,
  WindowControls,
  toast,
} from "@/components";
import { accounts, calendars, contacts, isIpcError, sync as syncApi } from "@/ipc/api";
import type { AddressBook, AppModule, Calendar, SyncModule } from "@/ipc/types";
import { shouldShowFirstRun } from "@/lib/accounts";
import { cn } from "@/lib/cn";
import { installEventBridge } from "@/lib/eventBridge";
import { installHotkeys, registerHotkeys } from "@/lib/hotkeys";
import { useT } from "@/lib/i18n";
import { isMac } from "@/lib/platform";
import { queryKeys } from "@/lib/queryKeys";
import { useShellStore } from "@/lib/store";
import { useSettingsSync } from "@/lib/useSettings";
import { newActionLabelKeys, moduleOrder, modules } from "./modules";
import { FirstRun } from "./FirstRun";
import { ImportDialogs } from "./ImportDialogs";
import { Logo } from "./Logo";
import styles from "./Shell.module.css";

function errorMessage(error: unknown): string {
  if (isIpcError(error)) return error.message;
  if (error instanceof Error) return error.message;
  return String(error);
}

/**
 * Modules whose data is fetched by polling (PLAN §6.2). Mail is excluded: IMAP
 * accounts stay current through IDLE, so switching to the mail module does not
 * need to start a sync.
 */
const moduleSyncTargets: Partial<Record<AppModule, SyncModule>> = {
  calendar: "calendar",
  people: "contacts",
  todo: "tasks",
};

/**
 * The sync module a manual action targets. Mail has no polling entry above
 * because IDLE keeps it current, but a user-requested sync still has to name
 * its module so the backend does not widen it to every module.
 */
export function syncTargetFor(module: AppModule): SyncModule {
  return moduleSyncTargets[module] ?? "mail";
}

/**
 * i18n key explaining why the active module's primary "new" action cannot be
 * used, or null when it can. Calendar events need a writable calendar and
 * contacts need a writable address book; without one the action would open an
 * editor that cannot save. `undefined` means the list is not cached yet, so
 * the action stays enabled and loading it can still succeed.
 */
export function newActionUnavailableKey(
  module: AppModule,
  calendarList: ReadonlyArray<Pick<Calendar, "isReadOnly">> | undefined,
  addressBookList: ReadonlyArray<Pick<AddressBook, "isReadOnly">> | undefined,
): string | null {
  if (module === "calendar") {
    if (calendarList === undefined) return null;
    return calendarList.some((calendar) => !calendar.isReadOnly)
      ? null
      : "shell.newEventUnavailable";
  }
  if (module === "people") {
    if (addressBookList === undefined) return null;
    return addressBookList.some((book) => !book.isReadOnly)
      ? null
      : "shell.newContactUnavailable";
  }
  return null;
}

/** Do not re-sync a module more than once in this window when the user flips between modules. */
const MODULE_SYNC_THROTTLE_MS = 30_000;

export function Shell() {
  const t = useT();
  useSettingsSync();

  const activeModule = useShellStore((state) => state.activeModule);
  const railCollapsed = useShellStore((state) => state.railCollapsed);
  const showSettings = useShellStore((state) => state.showSettings);
  const settingsAccountId = useShellStore((state) => state.settingsAccountId);
  const showAddAccount = useShellStore((state) => state.showAddAccount);
  const setShowAddAccount = useShellStore((state) => state.setShowAddAccount);
  const firstRunSkipped = useShellStore((state) => state.firstRunSkipped);
  const toggleRail = useShellStore((state) => state.toggleRail);
  const setActiveModule = useShellStore((state) => state.setActiveModule);
  const setShowSettings = useShellStore((state) => state.setShowSettings);

  const moduleDef = modules[activeModule];
  const mac = isMac();

  // Keep a module mounted once it has been opened. Remounting on every switch
  // threw away list scroll position, expanded threads and filters; only the
  // selected message survived because it lives in the shell store.
  const [mountedModules, setMountedModules] = useState<AppModule[]>([
    activeModule,
  ]);
  useEffect(() => {
    setMountedModules((current) =>
      current.includes(activeModule) ? current : [...current, activeModule],
    );
  }, [activeModule]);

  // Portalled surfaces (dialogs, popovers, the image viewer) live outside the
  // module subtree, so hiding the module does not hide them. Announcing the
  // switch lets them close themselves.
  useEffect(() => {
    // A focused control inside the module that is being hidden would keep the
    // focus (and trip aria-hidden warnings); move it out before hiding.
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    window.dispatchEvent(new Event("nuncio:module-changed"));
  }, [activeModule]);

  const accountsQuery = useQuery({
    queryKey: queryKeys.accounts(),
    queryFn: accounts.list,
    staleTime: 60_000,
  });

  // The nav header's "new" action belongs to the active module, so only that
  // module's target list needs to be known (shared cache keys with the module).
  const calendarsQuery = useQuery({
    queryKey: queryKeys.calendars(),
    queryFn: calendars.list,
    staleTime: 30_000,
    enabled: activeModule === "calendar",
    refetchOnWindowFocus: false,
  });
  const addressBooksQuery = useQuery({
    queryKey: queryKeys.addressBooks(),
    queryFn: contacts.addressBooks,
    staleTime: 30_000,
    enabled: activeModule === "people",
    refetchOnWindowFocus: false,
  });

  const [online, setOnline] = useState<boolean>(() =>
    typeof navigator === "undefined" ? true : navigator.onLine,
  );

  useEffect(() => installEventBridge(), []);
  useEffect(() => installHotkeys(), []);

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  const moduleSyncTimes = useRef<Partial<Record<AppModule, number>>>({});

  // PLAN §6.2: opening calendar / contacts / to-dos syncs that module right away.
  // Throttled per module so flipping between tabs does not hammer the backend.
  useEffect(() => {
    const target = moduleSyncTargets[activeModule];
    if (!target || !isTauri()) return;
    const now = Date.now();
    const previous = moduleSyncTimes.current[activeModule] ?? 0;
    if (now - previous < MODULE_SYNC_THROTTLE_MS) return;
    moduleSyncTimes.current[activeModule] = now;
    // Fire and forget: progress and failures are reported through the sync
    // status hub and module events, so this must not interrupt the user.
    syncApi.now(null, target).catch((error: unknown) => {
      // Allow the next module switch to retry after a transient failure.
      delete moduleSyncTimes.current[activeModule];
      console.warn(`[shell] background sync of ${target} failed`, error);
    });
  }, [activeModule]);

  const [syncBusy, setSyncBusy] = useState(false);
  const syncNow = useCallback(async () => {
    if (syncBusy) return;
    const module = syncTargetFor(activeModule);
    const moduleName = t(moduleDef.labelKey);
    setSyncBusy(true);
    try {
      await syncApi.now(null, module);
      toast.success(t("shell.syncDone", { module: moduleName }));
    } catch (error) {
      toast.error(t("shell.syncError", { module: moduleName }), errorMessage(error));
    } finally {
      setSyncBusy(false);
    }
  }, [activeModule, moduleDef.labelKey, syncBusy, t]);

  useEffect(() => {
    return registerHotkeys([
      {
        id: "shell.module.mail",
        keys: "Mod+1",
        handler: () => useShellStore.getState().setActiveModule("mail"),
      },
      {
        id: "shell.module.calendar",
        keys: "Mod+2",
        handler: () => useShellStore.getState().setActiveModule("calendar"),
      },
      {
        id: "shell.module.people",
        keys: "Mod+3",
        handler: () => useShellStore.getState().setActiveModule("people"),
      },
      {
        id: "shell.module.todo",
        keys: "Mod+4",
        handler: () => useShellStore.getState().setActiveModule("todo"),
      },
      {
        id: "shell.settings",
        keys: "Mod+,",
        handler: () => {
          const state = useShellStore.getState();
          state.setShowSettings(!state.showSettings);
        },
      },
      {
        id: "shell.sync",
        keys: "F5",
        allowInInputs: true,
        handler: () => {
          void syncNow();
        },
      },
    ]);
  }, [syncNow]);

  useEffect(() => {
    if (!moduleDef.hotkeys || moduleDef.hotkeys.length === 0) return;
    return registerHotkeys(moduleDef.hotkeys);
  }, [moduleDef]);

  useEffect(() => {
    document.title = `${t(moduleDef.labelKey)} — ${t("shell.appName")}`;
  }, [moduleDef.labelKey, t]);

  const newLabel = t(newActionLabelKeys[activeModule]);
  const syncNowLabel = t("shell.syncNow", { module: t(moduleDef.labelKey) });
  const onNew = moduleDef.onNew;
  const newActionBlockedKey = newActionUnavailableKey(
    activeModule,
    calendarsQuery.data,
    addressBooksQuery.data,
  );
  const newActionHint = newActionBlockedKey ? t(newActionBlockedKey) : undefined;
  const newActionButton = (
    <Button
      appearance="primary"
      icon={<Add24Regular />}
      fullWidth
      disabled={Boolean(newActionHint)}
      onClick={onNew}
    >
      {newLabel}
    </Button>
  );

  // Core always seeds the built-in "local" account, so a fresh install still
  // returns one entry: onboarding depends on a *connected* account, not on an
  // empty list.
  const showFirstRun =
    accountsQuery.isSuccess &&
    shouldShowFirstRun(accountsQuery.data, firstRunSkipped);

  return (
    <div className={styles.shell}>
      <header
        className={`${styles.titleBar} ${mac ? styles.titleBarMac : styles.titleBarControls}`}
        data-tauri-drag-region
      >
        <IconButton
          icon={<Navigation24Regular />}
          label={t("shell.toggleRail")}
          onClick={toggleRail}
        />
        <span className={styles.brand} data-tauri-drag-region>
          <Logo size={20} />
          <span className={styles.brandName}>{t("shell.appName")}</span>
        </span>
        <div className={styles.dragSpacer} data-tauri-drag-region />
        {mac ? null : <WindowControls />}
      </header>

      <div className={styles.workArea}>
        <aside
          className={railCollapsed ? `${styles.nav} ${styles.rail}` : styles.nav}
          aria-label={t("shell.moduleSwitcher")}
        >
          {onNew ? (
            <div className={styles.navHeader}>
              {railCollapsed ? (
                <IconButton
                  icon={<Add24Regular />}
                  label={newLabel}
                  appearance="primary"
                  disabled={Boolean(newActionHint)}
                  tooltip={newActionHint}
                  onClick={onNew}
                />
              ) : newActionHint ? (
                <Tooltip content={newActionHint} className={styles.railItemWrap}>
                  {newActionButton}
                </Tooltip>
              ) : (
                newActionButton
              )}
            </div>
          ) : null}

          <div className={styles.navBody}>
            <moduleDef.Sidebar />
          </div>

          <div className={styles.navFooter}>
            <div className={styles.footerRow}>
              <button
                type="button"
                className={cn(styles.syncNow, syncBusy && styles.syncNowBusy)}
                onClick={() => void syncNow()}
                aria-label={syncNowLabel}
                aria-busy={syncBusy || undefined}
                title={syncNowLabel}
              >
                <span className={styles.syncNowIcon} aria-hidden="true">
                  <ArrowSync16Regular />
                </span>
                <span className={styles.syncNowText}>{syncNowLabel}</span>
              </button>
              {!online ? (
                <span
                  className={styles.offlineIndicator}
                  role="status"
                  aria-label={t("shell.offlineIndicator")}
                  title={t("shell.offlineIndicator")}
                >
                  <WifiOff20Regular aria-hidden="true" />
                  <span className={styles.offlineIndicatorText}>
                    {t("shell.offlineIndicator")}
                  </span>
                </span>
              ) : null}
            </div>

            <div className={styles.switcher}>
              {moduleOrder.map((moduleId) => {
                const definition = modules[moduleId];
                const active = moduleId === activeModule;
                const button = (
                  <button
                    key={moduleId}
                    type="button"
                    className={`${styles.moduleButton} ${active ? styles.moduleButtonActive : ""}`}
                    aria-current={active ? "page" : undefined}
                    aria-label={t(definition.labelKey)}
                    onClick={() => setActiveModule(moduleId)}
                  >
                    <span className={styles.moduleIcon} aria-hidden="true">
                      <definition.Icon />
                    </span>
                    {!railCollapsed ? (
                      <span className={styles.moduleLabel}>{t(definition.labelKey)}</span>
                    ) : null}
                    <span className={styles.moduleDot}>
                      <ModuleSyncDot module={syncTargetFor(moduleId)} />
                    </span>
                  </button>
                );
                return railCollapsed ? (
                  <Tooltip
                    key={moduleId}
                    content={t(definition.labelKey)}
                    placement="right"
                    className={styles.railItemWrap}
                  >
                    {button}
                  </Tooltip>
                ) : (
                  button
                );
              })}
              <IconButton
                icon={<Settings24Regular />}
                label={t("shell.settings")}
                selected={showSettings}
                className={styles.settingsButton}
                aria-haspopup="dialog"
                onClick={() => setShowSettings(true)}
              />
            </div>
          </div>
        </aside>

        <main className={styles.main}>
          {!online ? (
            <div className={styles.offlineBanner} role="status">
              <WifiOff20Regular aria-hidden="true" />
              <span className={styles.offlineText}>{t("shell.offlineBanner")}</span>
              <Button size="small" appearance="subtle" onClick={() => void syncNow()}>
                {t("shell.offlineRetry")}
              </Button>
            </div>
          ) : null}

          {mountedModules.map((moduleId) => {
            const definition = modules[moduleId];
            const active = moduleId === activeModule;
            return (
              <div
                key={moduleId}
                className={styles.mainBody}
                // Hidden with visibility rather than display:none: a
                // display:none subtree loses its scroll offsets, which is
                // exactly the state this change is meant to keep.
                style={
                  active
                    ? undefined
                    : {
                        position: "absolute",
                        inset: 0,
                        visibility: "hidden",
                        pointerEvents: "none",
                      }
                }
                aria-hidden={active ? undefined : true}
              >
                <definition.Main />
              </div>
            );
          })}
        </main>
      </div>

      <SidePanel
        open={showSettings}
        onClose={() => setShowSettings(false)}
        title={t("shell.settings")}
        width={460}
      >
        <SettingsPanel accountId={settingsAccountId} onClose={() => setShowSettings(false)} />
      </SidePanel>

      <AddAccountDialog
        open={showAddAccount}
        onClose={() => setShowAddAccount(false)}
        onCreated={() => setShowAddAccount(false)}
      />

      <ImportDialogs />

      {showFirstRun ? <FirstRun /> : null}
    </div>
  );
}
