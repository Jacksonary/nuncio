//! External-link confirmation requests.
//!
//! Mail content and foreign top-level navigations never open a browser
//! directly. The backend validates the scheme, asks the window that initiated
//! the navigation to confirm through the in-app dialog (`app://external-link`),
//! and only opens the URL once that window answers with
//! `external_link_respond`. Requests are bound to their window and stay
//! pending until the user answers or the window is destroyed; a request that
//! was never answered is never opened silently.

use std::sync::{Mutex, MutexGuard};

use tauri::{AppHandle, Emitter, Manager};
use tracing::{debug, warn};
use url::Url;

use nuncio_core::events;
use nuncio_core::models::ExternalLinkRequest;

use crate::state::AppState;

/// Schemes that may leave the app. `tel:` is deliberately absent: it is not a
/// web/mail/calendar target and would bypass the confirmation boundary.
const ALLOWED_SCHEMES: [&str; 5] = ["http", "https", "mailto", "webcal", "webcals"];

/// Upper bound on queued confirmations per window; rapid clicks beyond this
/// are ignored rather than growing the queue without limit.
const MAX_PENDING_PER_WINDOW: usize = 8;

/// True when `url` uses one of the schemes the app may hand to the OS.
pub fn is_allowed_scheme(url: &Url) -> bool {
    ALLOWED_SCHEMES.contains(&url.scheme())
}

#[derive(Debug)]
struct PendingEntry {
    id: String,
    window: String,
    url: Url,
}

/// Pending confirmations keyed by window and request id.
///
/// A `Vec` keeps arrival order (the dialog shows requests in click order) and
/// stays tiny because each window holds at most [`MAX_PENDING_PER_WINDOW`].
#[derive(Debug, Default)]
pub struct PendingExternalLinks {
    entries: Mutex<Vec<PendingEntry>>,
}

impl PendingExternalLinks {
    pub fn new() -> Self {
        Self::default()
    }

    fn lock(&self) -> MutexGuard<'_, Vec<PendingEntry>> {
        self.entries
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// Queue a confirmation for `window`. Returns `None` when the per-window
    /// limit is reached. The request stays pending until the user answers it,
    /// it is removed explicitly, or the window is cleared.
    pub fn enqueue(&self, window: &str, url: Url) -> Option<ExternalLinkRequest> {
        let mut entries = self.lock();
        if entries
            .iter()
            .filter(|entry| entry.window == window)
            .count()
            >= MAX_PENDING_PER_WINDOW
        {
            return None;
        }
        let id = uuid::Uuid::new_v4().to_string();
        let request = ExternalLinkRequest {
            request_id: id.clone(),
            url: url.to_string(),
        };
        entries.push(PendingEntry {
            id,
            window: window.to_string(),
            url,
        });
        Some(request)
    }

    /// Pending requests for `window`, in arrival order.
    pub fn pending_for(&self, window: &str) -> Vec<ExternalLinkRequest> {
        let entries = self.lock();
        entries
            .iter()
            .filter(|entry| entry.window == window)
            .map(|entry| ExternalLinkRequest {
                request_id: entry.id.clone(),
                url: entry.url.to_string(),
            })
            .collect()
    }

    /// Remove and return a request owned by `window`.
    pub fn take(&self, window: &str, request_id: &str) -> Option<Url> {
        let mut entries = self.lock();
        let index = entries
            .iter()
            .position(|entry| entry.window == window && entry.id == request_id)?;
        Some(entries.remove(index).url)
    }

    /// Drop one request (for example when it could not be delivered).
    pub fn remove(&self, window: &str, request_id: &str) {
        let mut entries = self.lock();
        entries.retain(|entry| !(entry.window == window && entry.id == request_id));
    }

    /// Drop every request belonging to a window that is going away.
    pub fn clear_window(&self, window: &str) {
        let mut entries = self.lock();
        entries.retain(|entry| entry.window != window);
    }
}

/// Validate `url` and ask `window_label` to confirm opening it.
///
/// The URL is never opened here. When the window is missing or the event
/// cannot be delivered the request is discarded; a window whose frontend is
/// not ready yet picks the pending request up through `external_link_pending`.
pub fn request(app: &AppHandle, window_label: &str, url: Url) {
    if !is_allowed_scheme(&url) {
        debug!(
            scheme = url.scheme(),
            host = url.host_str(),
            "ignoring an unsupported link scheme"
        );
        return;
    }
    if app.get_webview_window(window_label).is_none() {
        debug!(
            window = window_label,
            scheme = url.scheme(),
            "ignoring a link from a window that is gone"
        );
        return;
    }
    let Some(state) = app.try_state::<AppState>() else {
        warn!("external link request arrived before application state was ready");
        return;
    };
    let Some(request) = state
        .pending_external_links
        .enqueue(window_label, url.clone())
    else {
        debug!(
            window = window_label,
            "too many pending external link confirmations"
        );
        return;
    };
    if let Err(error) = app.emit_to(window_label, events::EXTERNAL_LINK, &request) {
        warn!(
            window = window_label,
            %error,
            "cannot send an external link confirmation"
        );
        state
            .pending_external_links
            .remove(window_label, &request.request_id);
        return;
    }
    debug!(
        window = window_label,
        request = %request.request_id,
        scheme = url.scheme(),
        host = url.host_str(),
        "asking the user to confirm an external link"
    );
}

/// Requests waiting for `window_label` (used when its frontend mounts late).
pub fn pending_requests(state: &AppState, window_label: &str) -> Vec<ExternalLinkRequest> {
    state.pending_external_links.pending_for(window_label)
}

/// Apply the user's decision. Returns whether a matching pending request was
/// found; unknown and cross-window ids are rejected without opening.
pub fn respond(state: &AppState, window_label: &str, request_id: &str, open: bool) -> bool {
    let Some(url) = state.pending_external_links.take(window_label, request_id) else {
        debug!(
            window = window_label,
            "external link confirmation is no longer pending"
        );
        return false;
    };
    // Defense in depth: the request was validated on enqueue, but the open
    // path re-checks the allowlist rather than trusting stored state.
    if !is_allowed_scheme(&url) {
        debug!(
            scheme = url.scheme(),
            "refusing to open an unsupported link scheme"
        );
        return false;
    }
    if open {
        crate::windows::open_confirmed_url(&state.app, url);
    }
    true
}

/// Forget requests of a destroyed window.
pub fn clear_window(state: &AppState, window_label: &str) {
    state.pending_external_links.clear_window(window_label);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn url(value: &str) -> Url {
        Url::parse(value).expect("url")
    }

    #[test]
    fn scheme_allowlist() {
        for allowed in [
            "http://example.com",
            "https://example.com/a?b=c",
            "mailto:user@example.com",
            "webcal://example.com/feed.ics",
            "webcals://example.com/feed.ics",
        ] {
            assert!(is_allowed_scheme(&url(allowed)), "{allowed}");
        }
        for rejected in [
            "file:///etc/passwd",
            "javascript:alert(1)",
            "data:text/html,hi",
            "tel:+123456",
            "ftp://example.com/a",
        ] {
            assert!(!is_allowed_scheme(&url(rejected)), "{rejected}");
        }
    }

    #[test]
    fn enqueue_and_take_are_bound_to_the_originating_window() {
        let pending = PendingExternalLinks::new();
        let request = pending
            .enqueue("msg-1", url("https://example.com/a"))
            .expect("queued");
        assert_eq!(pending.pending_for("msg-1"), vec![request.clone()]);
        assert!(pending.pending_for("main").is_empty());

        // Another window cannot answer this request.
        assert!(pending.take("main", &request.request_id).is_none());
        assert_eq!(pending.pending_for("msg-1"), vec![request.clone()]);

        let taken = pending.take("msg-1", &request.request_id).expect("owned");
        assert_eq!(taken.as_str(), "https://example.com/a");
        assert!(pending.pending_for("msg-1").is_empty());
        assert!(pending.take("msg-1", &request.request_id).is_none());
    }

    #[test]
    fn unanswered_requests_stay_pending_across_queries() {
        let pending = PendingExternalLinks::new();
        let request = pending
            .enqueue("main", url("https://example.com/a"))
            .expect("queued");
        // Repeated catch-up queries and foreign-window answers must not drop
        // the request; it only goes away when the user answers it.
        for _ in 0..10 {
            assert_eq!(pending.pending_for("main"), vec![request.clone()]);
            assert!(pending.take("other", &request.request_id).is_none());
        }
        let taken = pending
            .take("main", &request.request_id)
            .expect("still pending");
        assert_eq!(taken.as_str(), "https://example.com/a");
        assert!(pending.pending_for("main").is_empty());
    }

    #[test]
    fn per_window_queue_is_bounded() {
        let pending = PendingExternalLinks::new();
        for index in 0..MAX_PENDING_PER_WINDOW {
            assert!(pending
                .enqueue("main", url(&format!("https://example.com/{index}")))
                .is_some());
        }
        assert!(pending
            .enqueue("main", url("https://example.com/overflow"))
            .is_none());
        // Other windows keep their own budget.
        assert!(pending
            .enqueue("msg-1", url("https://example.com/other"))
            .is_some());
    }

    #[test]
    fn clear_window_drops_only_that_windows_requests() {
        let pending = PendingExternalLinks::new();
        let main = pending
            .enqueue("main", url("https://example.com/main"))
            .expect("queued");
        let message = pending
            .enqueue("msg-1", url("https://example.com/message"))
            .expect("queued");
        pending.clear_window("msg-1");
        assert_eq!(pending.pending_for("main"), vec![main]);
        assert!(pending.pending_for("msg-1").is_empty());
        assert!(pending.take("msg-1", &message.request_id).is_none());
    }

    #[test]
    fn remove_drops_one_request() {
        let pending = PendingExternalLinks::new();
        let first = pending
            .enqueue("main", url("https://example.com/1"))
            .expect("queued");
        let second = pending
            .enqueue("main", url("https://example.com/2"))
            .expect("queued");
        pending.remove("main", &first.request_id);
        assert_eq!(pending.pending_for("main"), vec![second]);
    }
}
