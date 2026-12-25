/**
 * In-app confirmation for links that would leave Nuncio.
 *
 * The backend routes a request to the window that initiated the navigation
 * (`app://external-link`); the event bridge feeds the queue and this host
 * renders the same Dialog primitives as the rest of the app. Mounted once per
 * window in `App`, next to `ConfirmHost`.
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  Globe16Regular,
  Globe24Regular,
  Mail16Regular,
  Mail24Regular,
} from "@fluentui/react-icons";
import { externalLink } from "@/ipc/api";
import {
  describeExternalLink,
  getExternalLinkRequests,
  removeExternalLinkRequest,
  subscribeExternalLinkRequests,
} from "@/lib/externalLink";
import { useT } from "@/lib/i18n";
import { Button } from "./Button";
import { Dialog } from "./Dialog";
import styles from "./ExternalLinkDialog.module.css";

export function ExternalLinkHost() {
  const t = useT();
  const requests = useSyncExternalStore(
    subscribeExternalLinkRequests,
    getExternalLinkRequests,
    getExternalLinkRequests,
  );
  const request = requests[0] ?? null;
  const [busy, setBusy] = useState(false);
  const cancelRef = useRef<HTMLButtonElement | null>(null);

  const display = useMemo(
    () => (request ? describeExternalLink(request.url) : null),
    [request],
  );

  // A queued request replaces the previous one in the same dialog instance;
  // put focus back on Cancel (the safe default) once the answer is in flight.
  useEffect(() => {
    if (request && !busy) cancelRef.current?.focus();
  }, [request, busy]);

  const respond = useCallback(
    async (open: boolean) => {
      if (!request || busy) return;
      setBusy(true);
      try {
        await externalLink.respond(request.requestId, open);
      } catch (error) {
        console.warn("[externalLink] respond failed", error);
      } finally {
        removeExternalLinkRequest(request.requestId);
        setBusy(false);
      }
    },
    [request, busy],
  );

  if (!request || !display) return null;

  const isMail = display.kind === "mail";
  // For mailto links the address is the useful target; the scheme stays
  // visible underneath. Web links lead with scheme + host.
  const primary = isMail ? display.target || display.origin : display.origin;
  const secondary = isMail ? (display.target ? display.origin : "") : display.detail;

  return (
    <Dialog
      open
      onClose={() => void respond(false)}
      title={t("shell.externalLink.title")}
      icon={isMail ? <Mail24Regular /> : <Globe24Regular />}
      width="min(100%, 460px)"
      dismissible={!busy}
      closeOnBackdrop={false}
      initialFocusRef={cancelRef}
      footer={
        <>
          <Button
            ref={cancelRef}
            appearance="subtle"
            disabled={busy}
            onClick={() => void respond(false)}
          >
            {t("shell.externalLink.cancel")}
          </Button>
          <Button
            appearance="primary"
            loading={busy}
            onClick={() => void respond(true)}
          >
            {t("shell.externalLink.open")}
          </Button>
        </>
      }
    >
      <p className={styles.hint}>{t("shell.externalLink.hint")}</p>
      <div className={styles.linkBox}>
        <span className={styles.linkIcon} aria-hidden="true">
          {isMail ? <Mail16Regular /> : <Globe16Regular />}
        </span>
        <div className={styles.linkText}>
          <span className={styles.primary}>{primary}</span>
          {secondary ? <span className={styles.secondary}>{secondary}</span> : null}
        </div>
      </div>
      {display.truncated ? (
        <p className={styles.note}>{t("shell.externalLink.truncated")}</p>
      ) : null}
    </Dialog>
  );
}
