import { refreshPage } from "../api/webBuild";
import { useConnectionStore } from "../stores/connection";
import { RefreshIcon } from "./Icons";

// A card over the top of the app once the server has a newer web build
// than this page (api/webBuild.ts). It has no close: it stays until the
// page is refreshed. The region stays, empty, until then, as a live region
// that comes and goes is not reliably read out.
export function RefreshNotice() {
  const pageOutdated = useConnectionStore((s) => s.pageOutdated);
  return (
    <div className="refresh-notice-region" role="status">
      {pageOutdated && (
        <div className="refresh-notice popover">
          <span className="refresh-notice-icon">
            <RefreshIcon />
          </span>
          <p>Stoop has been updated.</p>
          <button type="button" className="primary" onClick={refreshPage}>
            Refresh
          </button>
        </div>
      )}
    </div>
  );
}
