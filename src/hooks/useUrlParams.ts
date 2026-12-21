import { useCallback, useRef } from "react";
import { useSearchParams } from "react-router-dom";

export interface UpdateOptions {
  /** Add a history entry instead of replacing the current one. Defaults to replace. */
  push?: boolean;
}

/**
 * The current query string plus an `update` that edits it in place.
 * Several updates in one event compose instead of overwriting each other.
 */
export function useUrlParams() {
  const [searchParams, setSearchParams] = useSearchParams();
  const latest = useRef(searchParams);
  latest.current = searchParams;

  const update = useCallback(
    (edit: (params: URLSearchParams) => void, { push = false }: UpdateOptions = {}) => {
      const next = new URLSearchParams(latest.current);
      edit(next);
      if (next.toString() === latest.current.toString()) return;
      latest.current = next;
      setSearchParams(next, { replace: !push });
    },
    [setSearchParams],
  );

  return [searchParams, update] as const;
}
