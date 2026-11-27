import { invoke } from "@tauri-apps/api/core";
import type { AppErrorPayload, ErrorKind } from "@/types";

/** Error raised by a backend command. */
export class AppError extends Error {
  readonly kind: ErrorKind;
  readonly detail?: string;

  constructor(payload: AppErrorPayload) {
    super(payload.message);
    this.name = "AppError";
    this.kind = payload.kind;
    this.detail = payload.detail;
  }
}

export function isAppError(e: unknown): e is AppError {
  return e instanceof AppError;
}

export function toAppError(e: unknown): AppError {
  if (e instanceof AppError) return e;
  if (e && typeof e === "object" && "kind" in e && "message" in e) {
    return new AppError(e as AppErrorPayload);
  }
  if (e instanceof Error) return new AppError({ kind: "internal", message: e.message });
  return new AppError({ kind: "internal", message: String(e) });
}

/** Typed wrapper around Tauri's invoke that normalises errors. */
export async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(command, args);
  } catch (e) {
    throw toAppError(e);
  }
}

let counter = 0;
/** Unique id for a cancellable long-running operation. */
export function newOpId(prefix: string): string {
  counter += 1;
  return `${prefix}-${Date.now().toString(36)}-${counter}`;
}
