import { PARAM } from "./urlState";

const STORAGE_KEY = "discovery-search";

/** Remembers the discovery page's query string so links back from the cart restore the same view. */
export function rememberDiscoverySearch(search: string) {
  const params = new URLSearchParams(search);
  params.delete(PARAM.detailTab);
  const s = params.toString();
  try {
    if (s) sessionStorage.setItem(STORAGE_KEY, `?${s}`);
    else sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Storage unavailable (private mode, quota): links fall back to the plain discovery page.
  }
}

/** Path back to the discovery page as the user last left it. */
export function discoveryReturnPath(): string {
  try {
    return `/${sessionStorage.getItem(STORAGE_KEY) ?? ""}`;
  } catch {
    return "/";
  }
}
