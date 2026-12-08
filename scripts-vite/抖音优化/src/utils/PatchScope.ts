/**
 * Reversible patch scope for prototype methods, property descriptors, storage
 * entries, and custom teardown hooks. Restores patches in LIFO order so
 * repeated feature toggles never stack wrappers or leak overrides.
 */

type PatchErrorHandler = (error: unknown) => void;

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export class PatchScope {
  private cleanups: (() => void)[] = [];
  private restored = false;
  private readonly onError?: PatchErrorHandler;

  constructor(options?: { onError?: PatchErrorHandler }) {
    this.onError = options?.onError;
  }

  get isRestored() {
    return this.restored;
  }

  addCleanup(cleanup: () => void) {
    if (this.restored) {
      this.runCleanupSafely(cleanup);
      return;
    }
    this.cleanups.push(cleanup);
  }

  patchMethod<TTarget extends object, TKey extends keyof TTarget>(
    target: TTarget | null | undefined,
    key: TKey,
    createWrapper: (
      original: Extract<TTarget[TKey], (...args: any[]) => any>
    ) => Extract<TTarget[TKey], (...args: any[]) => any>
  ): boolean {
    if (this.restored || target == null) {
      return false;
    }
    const original = target[key];
    if (typeof original !== "function") {
      return false;
    }
    const hadOwn = Object.prototype.hasOwnProperty.call(target, key);
    const originalDescriptor = Object.getOwnPropertyDescriptor(target, key);
    if (hadOwn && originalDescriptor && !originalDescriptor.configurable && !originalDescriptor.writable) {
      return false;
    }
    const wrapped = createWrapper(original as Extract<TTarget[TKey], (...args: any[]) => any>);

    try {
      if (!hadOwn || !originalDescriptor?.writable) {
        Object.defineProperty(target, key, {
          value: wrapped,
          writable: true,
          enumerable: originalDescriptor?.enumerable ?? true,
          configurable: true,
        });
      } else {
        target[key] = wrapped;
      }
    } catch (error) {
      this.onError?.(error);
      return false;
    }

    this.cleanups.push(() => {
      if (hadOwn && originalDescriptor) {
        try {
          Object.defineProperty(target, key, originalDescriptor);
          return;
        } catch {
          // Fall back to direct assignment for non-configurable writable properties.
        }
        target[key] = original;
        return;
      }
      Reflect.deleteProperty(target, key);
    });
    return true;
  }

  patchDescriptor<TTarget extends object>(
    target: TTarget | null | undefined,
    key: PropertyKey,
    descriptor: PropertyDescriptor
  ): boolean {
    if (this.restored || target == null) {
      return false;
    }
    const hadOwn = Object.prototype.hasOwnProperty.call(target, key);
    const originalDescriptor = Object.getOwnPropertyDescriptor(target, key);

    Object.defineProperty(target, key, {
      configurable: true,
      ...descriptor,
    });

    this.cleanups.push(() => {
      if (hadOwn && originalDescriptor) {
        Object.defineProperty(target, key, originalDescriptor);
        return;
      }
      Reflect.deleteProperty(target, key);
    });
    return true;
  }

  patchStorage(storage: StorageLike | null | undefined, key: string, newValue: string): boolean {
    if (this.restored || storage == null) {
      return false;
    }
    const previousValue = storage.getItem(key);
    storage.setItem(key, newValue);

    this.cleanups.push(() => {
      if (previousValue === null) {
        storage.removeItem(key);
      } else {
        storage.setItem(key, previousValue);
      }
    });
    return true;
  }

  restore() {
    if (this.restored) {
      return;
    }
    this.restored = true;
    const pending = this.cleanups;
    this.cleanups = [];
    for (let index = pending.length - 1; index >= 0; index--) {
      this.runCleanupSafely(pending[index]);
    }
  }

  private runCleanupSafely(cleanup: () => void) {
    try {
      cleanup();
    } catch (error) {
      this.onError?.(error);
    }
  }
}
