import { useCallback, useEffect, useRef, useState } from "react";
import { toAppError, type AppError } from "@/services/ipc";

export interface AsyncState<T> {
  data: T | null;
  error: AppError | null;
  loading: boolean;
  reload: () => void;
}

/** Run an async loader whenever `deps` change; stale results are ignored. */
export function useAsync<T>(loader: (() => Promise<T>) | null, deps: unknown[]): AsyncState<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<AppError | null>(null);
  const [loading, setLoading] = useState(false);
  const [nonce, setNonce] = useState(0);
  const seq = useRef(0);

  useEffect(() => {
    if (!loader) {
      setData(null);
      setError(null);
      setLoading(false);
      return;
    }
    const id = ++seq.current;
    setLoading(true);
    setError(null);
    loader()
      .then((v) => {
        if (id === seq.current) {
          setData(v);
          setLoading(false);
        }
      })
      .catch((e) => {
        if (id === seq.current) {
          setError(toAppError(e));
          setData(null);
          setLoading(false);
        }
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, nonce]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);
  return { data, error, loading, reload };
}
