/**
 * Composable PatchManager and reversible PatchScope for prototype methods,
 * property descriptors, storage entries, JSON storage sub-fields, and custom
 * teardown hooks.
 *
 * - Method patches compose as a managed stack (`A -> B -> C`): removing `B` in
 *   any order (FIFO or LIFO) rebuilds `A -> C` cleanly without dropping `C`.
 * - Descriptor, storage, and JSON sub-field restorations use compare-and-swap
 *   (CAS) checks so external mutations made while a patch is active are never
 *   clobbered on cleanup.
 */

type PatchErrorHandler = (error: unknown) => void;

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

type AnyFn = (...args: any[]) => any;

type MethodPatchEntry = {
  id: symbol;
  owner: string;
  wrapper: AnyFn;
};

type MethodPatchSlot = {
  target: object;
  key: PropertyKey;
  hadOwn: boolean;
  originalDescriptor: PropertyDescriptor | undefined;
  originalFn: AnyFn;
  entries: MethodPatchEntry[];
  installedFn: AnyFn;
};

type DescriptorPatchEntry = {
  id: symbol;
  owner: string;
  descriptor: PropertyDescriptor;
};

type DescriptorPatchSlot = {
  target: object;
  key: PropertyKey;
  hadOwn: boolean;
  originalDescriptor: PropertyDescriptor | undefined;
  entries: DescriptorPatchEntry[];
  installedDescriptor: PropertyDescriptor;
};

const methodStacksByTarget = new WeakMap<object, Map<PropertyKey, MethodPatchSlot>>();
const descriptorStacksByTarget = new WeakMap<object, Map<PropertyKey, DescriptorPatchSlot>>();

const writePropertyValue = (
  target: object,
  key: PropertyKey,
  value: unknown,
  hadOwn: boolean,
  originalDescriptor: PropertyDescriptor | undefined
) => {
  if (!hadOwn || !originalDescriptor?.writable) {
    Object.defineProperty(target, key, {
      value,
      writable: true,
      enumerable: originalDescriptor?.enumerable ?? true,
      configurable: true,
    });
  } else {
    Reflect.set(target, key, value);
  }
};

const restoreOriginalProperty = (
  target: object,
  key: PropertyKey,
  hadOwn: boolean,
  originalDescriptor: PropertyDescriptor | undefined,
  fallbackValue?: unknown
) => {
  if (hadOwn && originalDescriptor) {
    try {
      Object.defineProperty(target, key, originalDescriptor);
      return;
    } catch {
      // Fall back to direct assignment for non-configurable writable properties.
    }
    if (fallbackValue !== undefined) {
      Reflect.set(target, key, fallbackValue);
    }
    return;
  }
  Reflect.deleteProperty(target, key);
};

const descriptorsMatch = (
  current: PropertyDescriptor | undefined,
  expected: PropertyDescriptor | undefined
): boolean => {
  if (!current || !expected) {
    return current === expected;
  }
  return (
    current.value === expected.value &&
    current.get === expected.get &&
    current.set === expected.set &&
    current.writable === expected.writable &&
    current.enumerable === expected.enumerable &&
    current.configurable === expected.configurable
  );
};

const finalizeEmptyMethodSlot = (slot: MethodPatchSlot): boolean => {
  const { target, key, hadOwn, originalDescriptor, originalFn, entries } = slot;
  if (entries.length > 0) {
    return true;
  }
  const current = Reflect.get(target, key);
  // CAS: only restore original if no external code replaced our installed dispatcher.
  if (current === slot.installedFn) {
    restoreOriginalProperty(target, key, hadOwn, originalDescriptor, originalFn);
  }
  const targetMap = methodStacksByTarget.get(target);
  if (targetMap?.get(key) === slot) {
    targetMap.delete(key);
    if (targetMap.size === 0) {
      methodStacksByTarget.delete(target);
    }
  }
  return true;
};

const rebuildDescriptorSlot = (slot: DescriptorPatchSlot): boolean => {
  const { target, key, hadOwn, originalDescriptor, entries } = slot;
  const currentDescriptor = Object.getOwnPropertyDescriptor(target, key);
  const stillOwnsProperty = descriptorsMatch(currentDescriptor, slot.installedDescriptor);

  if (entries.length === 0) {
    if (stillOwnsProperty) {
      restoreOriginalProperty(target, key, hadOwn, originalDescriptor);
    }
    const targetMap = descriptorStacksByTarget.get(target);
    if (targetMap?.get(key) === slot) {
      targetMap.delete(key);
      if (targetMap.size === 0) {
        descriptorStacksByTarget.delete(target);
      }
    }
    return true;
  }

  if (!stillOwnsProperty) {
    // External script modified the descriptor; keep slot metadata without overwriting it.
    return false;
  }
  const top = entries[entries.length - 1];
  const nextDescriptor: PropertyDescriptor = {
    configurable: true,
    ...top.descriptor,
  };
  Object.defineProperty(target, key, nextDescriptor);
  slot.installedDescriptor = Object.getOwnPropertyDescriptor(target, key) ?? nextDescriptor;
  return true;
};

const safeSerialize = (value: unknown): string | undefined => {
  try {
    return JSON.stringify(value);
  } catch {
    return undefined;
  }
};

const safeClone = <T>(value: T): T => {
  const serialized = safeSerialize(value);
  if (serialized === undefined) {
    return value;
  }
  return JSON.parse(serialized) as T;
};

const resolveContainerObject = (root: unknown, path: readonly string[]): Record<string, unknown> | null => {
  let cursor: unknown = root;
  for (let index = 0; index < path.length; index++) {
    if (typeof cursor !== "object" || cursor == null || Array.isArray(cursor)) {
      return null;
    }
    cursor = (cursor as Record<string, unknown>)[path[index]];
  }
  if (typeof cursor !== "object" || cursor == null || Array.isArray(cursor)) {
    return null;
  }
  return cursor as Record<string, unknown>;
};

export const PatchManager = {
  /**
   * Composable method patch. Returns an idempotent unpatch function or `null`
   * if the target property is not a patchable function.
   *
   * `factory` is invoked strictly once at registration time and receives a
   * dynamic `previous` delegate so removing any middle patch never re-runs
   * sibling factories or resets their closure state.
   */
  patchMethod<TTarget extends object, TKey extends keyof TTarget>(options: {
    target: TTarget | null | undefined;
    key: TKey;
    owner?: string;
    factory: (previous: Extract<TTarget[TKey], AnyFn>) => Extract<TTarget[TKey], AnyFn>;
    onError?: PatchErrorHandler;
  }): (() => void) | null {
    const { target, key, owner = "anonymous", factory, onError } = options;
    if (target == null) {
      return null;
    }
    let targetMap = methodStacksByTarget.get(target);
    let slot = targetMap?.get(key);
    const currentValue = Reflect.get(target, key);

    // If an external script replaced our installed dispatcher, start a fresh base on top of it
    // instead of clobbering external behavior.
    if (slot && currentValue !== slot.installedFn) {
      slot = undefined;
    }

    let createdSlot = false;
    if (!slot) {
      if (typeof currentValue !== "function") {
        return null;
      }
      const hadOwn = Object.prototype.hasOwnProperty.call(target, key);
      const originalDescriptor = Object.getOwnPropertyDescriptor(target, key);
      if (hadOwn && originalDescriptor && !originalDescriptor.configurable && !originalDescriptor.writable) {
        return null;
      }
      const nextSlot: MethodPatchSlot = {
        target,
        key,
        hadOwn,
        originalDescriptor,
        originalFn: currentValue as AnyFn,
        entries: [],
        installedFn: currentValue as AnyFn,
      };
      nextSlot.installedFn = function (this: unknown, ...args: unknown[]) {
        if (nextSlot.entries.length === 0) {
          return nextSlot.originalFn.apply(this, args);
        }
        return nextSlot.entries[nextSlot.entries.length - 1].wrapper.apply(this, args);
      };
      slot = nextSlot;
      createdSlot = true;
    }

    const activeSlot = slot;
    const entryId = Symbol(owner);
    let entry!: MethodPatchEntry;
    const dynamicPrevious: AnyFn = function (this: unknown, ...args: unknown[]) {
      const myIndex = activeSlot.entries.indexOf(entry);
      if (myIndex > 0) {
        return activeSlot.entries[myIndex - 1].wrapper.apply(this, args);
      }
      return activeSlot.originalFn.apply(this, args);
    };

    try {
      const wrapper = factory(dynamicPrevious as Extract<TTarget[TKey], AnyFn>);
      if (typeof wrapper !== "function") {
        throw new TypeError(`[PatchManager] method patch factory for "${String(key)}" must return a function`);
      }
      entry = {
        id: entryId,
        owner,
        wrapper,
      };
      activeSlot.entries.push(entry);
      if (createdSlot) {
        writePropertyValue(target, key, activeSlot.installedFn, activeSlot.hadOwn, activeSlot.originalDescriptor);
        if (!targetMap) {
          targetMap = new Map<PropertyKey, MethodPatchSlot>();
          methodStacksByTarget.set(target, targetMap);
        }
        targetMap.set(key, activeSlot);
      }
    } catch (error) {
      const idx = entry ? activeSlot.entries.indexOf(entry) : -1;
      if (idx >= 0) {
        activeSlot.entries.splice(idx, 1);
      }
      if (createdSlot && activeSlot.entries.length === 0) {
        if (targetMap?.get(key) === activeSlot) {
          targetMap.delete(key);
          if (targetMap.size === 0) {
            methodStacksByTarget.delete(target);
          }
        }
      }
      onError?.(error);
      return null;
    }

    let unpatched = false;
    return () => {
      if (unpatched) {
        return;
      }
      unpatched = true;
      const entryIndex = activeSlot.entries.findIndex((item) => item.id === entryId);
      if (entryIndex === -1) {
        return;
      }
      const current = Reflect.get(target, key);
      activeSlot.entries.splice(entryIndex, 1);
      if (current !== activeSlot.installedFn) {
        // External script overwrote the method; drop our stack bookkeeping without clobbering it.
        if (activeSlot.entries.length === 0) {
          const map = methodStacksByTarget.get(target);
          if (map?.get(key) === activeSlot) {
            map.delete(key);
            if (map.size === 0) {
              methodStacksByTarget.delete(target);
            }
          }
        }
        return;
      }
      try {
        finalizeEmptyMethodSlot(activeSlot);
      } catch (error) {
        onError?.(error);
      }
    };
  },

  /**
   * Composable descriptor patch with CAS restore semantics and unified initial error boundary.
   */
  patchDescriptor<TTarget extends object>(options: {
    target: TTarget | null | undefined;
    key: PropertyKey;
    owner?: string;
    descriptor: PropertyDescriptor;
    onError?: PatchErrorHandler;
  }): (() => void) | null {
    const { target, key, owner = "anonymous", descriptor, onError } = options;
    if (target == null) {
      return null;
    }
    let targetMap = descriptorStacksByTarget.get(target);
    let slot = targetMap?.get(key);
    let currentDescriptor: PropertyDescriptor | undefined;
    try {
      currentDescriptor = Object.getOwnPropertyDescriptor(target, key);
    } catch (error) {
      onError?.(error);
      return null;
    }

    if (slot && !descriptorsMatch(currentDescriptor, slot.installedDescriptor)) {
      slot = undefined;
    }

    const nextDescriptor: PropertyDescriptor = {
      configurable: true,
      ...descriptor,
    };

    try {
      if (!slot) {
        const hadOwn = Object.prototype.hasOwnProperty.call(target, key);
        if (hadOwn && currentDescriptor && !currentDescriptor.configurable) {
          throw new TypeError(`Cannot redefine non-configurable property: ${String(key)}`);
        }
        Object.defineProperty(target, key, nextDescriptor);
        slot = {
          target,
          key,
          hadOwn,
          originalDescriptor: currentDescriptor,
          entries: [],
          installedDescriptor: Object.getOwnPropertyDescriptor(target, key) ?? nextDescriptor,
        };
        if (!targetMap) {
          targetMap = new Map<PropertyKey, DescriptorPatchSlot>();
          descriptorStacksByTarget.set(target, targetMap);
        }
        targetMap.set(key, slot);
      } else {
        Object.defineProperty(target, key, nextDescriptor);
        slot.installedDescriptor = Object.getOwnPropertyDescriptor(target, key) ?? nextDescriptor;
      }
    } catch (error) {
      onError?.(error);
      return null;
    }

    const entry: DescriptorPatchEntry = {
      id: Symbol(owner),
      owner,
      descriptor,
    };
    slot.entries.push(entry);

    const activeSlot = slot;
    let unpatched = false;
    return () => {
      if (unpatched) {
        return;
      }
      unpatched = true;
      const entryIndex = activeSlot.entries.findIndex((item) => item.id === entry.id);
      if (entryIndex === -1) {
        return;
      }
      activeSlot.entries.splice(entryIndex, 1);
      try {
        rebuildDescriptorSlot(activeSlot);
      } catch (error) {
        onError?.(error);
      }
    };
  },

  /**
   * Compare-and-swap storage patch: supports both `setItem` (`string`) and
   * `removeItem` (`null`), restoring previous value only when storage still
   * equals what this patch wrote.
   */
  patchStorage(options: {
    storage: StorageLike | null | undefined;
    key: string;
    newValue: string | null;
    onError?: PatchErrorHandler;
  }): (() => void) | null {
    const { storage, key, newValue, onError } = options;
    if (storage == null) {
      return null;
    }
    let previousValue: string | null;
    try {
      previousValue = storage.getItem(key);
      if (newValue === null) {
        storage.removeItem(key);
      } else {
        storage.setItem(key, newValue);
      }
    } catch (error) {
      onError?.(error);
      return null;
    }

    let unpatched = false;
    return () => {
      if (unpatched) {
        return;
      }
      unpatched = true;
      try {
        if (storage.getItem(key) !== newValue) {
          return;
        }
        if (previousValue === null) {
          storage.removeItem(key);
        } else {
          storage.setItem(key, previousValue);
        }
      } catch (error) {
        onError?.(error);
      }
    };
  },

  /**
   * Sub-field compare-and-swap JSON storage patch: only modifies and restores
   * targeted keys inside a nested JSON object, preserving unrelated keys added
   * or updated by the host page while this patch was active.
   */
  patchJsonStorageFields(options: {
    storage: StorageLike | null | undefined;
    key: string;
    containerPath: readonly string[];
    fields: Record<string, unknown>;
    onError?: PatchErrorHandler;
  }): (() => void) | null {
    const { storage, key, containerPath, fields, onError } = options;
    if (storage == null) {
      return null;
    }
    let raw: string | null;
    try {
      raw = storage.getItem(key);
    } catch (error) {
      onError?.(error);
      return null;
    }
    if (typeof raw !== "string" || raw.trim() === "") {
      return null;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return null;
    }
    const container = resolveContainerObject(parsed, containerPath);
    if (!container) {
      return null;
    }

    type SavedFieldRecord = {
      fieldKey: string;
      existed: boolean;
      previousValue: unknown;
      writtenSerialized: string | undefined;
    };
    const savedRecords: SavedFieldRecord[] = [];
    try {
      for (const [fieldKey, nextValue] of Object.entries(fields)) {
        const existed = Object.prototype.hasOwnProperty.call(container, fieldKey);
        const previousValue = existed ? safeClone(container[fieldKey]) : undefined;
        const clonedNext = safeClone(nextValue);
        container[fieldKey] = clonedNext;
        savedRecords.push({
          fieldKey,
          existed,
          previousValue,
          writtenSerialized: safeSerialize(clonedNext),
        });
      }
      storage.setItem(key, JSON.stringify(parsed));
    } catch (error) {
      onError?.(error);
      return null;
    }

    let unpatched = false;
    return () => {
      if (unpatched) {
        return;
      }
      unpatched = true;
      try {
        const currentRaw = storage.getItem(key);
        if (typeof currentRaw !== "string" || currentRaw.trim() === "") {
          return;
        }
        let currentParsed: unknown;
        try {
          currentParsed = JSON.parse(currentRaw);
        } catch {
          return;
        }
        const currentContainer = resolveContainerObject(currentParsed, containerPath);
        if (!currentContainer) {
          return;
        }
        let mutated = false;
        for (let index = savedRecords.length - 1; index >= 0; index--) {
          const record = savedRecords[index];
          if (!Object.prototype.hasOwnProperty.call(currentContainer, record.fieldKey)) {
            continue;
          }
          // CAS per sub-field: only restore if the field still equals what this patch wrote.
          if (safeSerialize(currentContainer[record.fieldKey]) !== record.writtenSerialized) {
            continue;
          }
          if (record.existed) {
            currentContainer[record.fieldKey] = safeClone(record.previousValue);
          } else {
            delete currentContainer[record.fieldKey];
          }
          mutated = true;
        }
        if (mutated) {
          storage.setItem(key, JSON.stringify(currentParsed));
        }
      } catch (error) {
        onError?.(error);
      }
    };
  },
};

export class PatchScope {
  private cleanups: (() => void)[] = [];
  private restored = false;
  private readonly owner: string;
  private readonly onError?: PatchErrorHandler;

  constructor(options?: { owner?: string; onError?: PatchErrorHandler }) {
    this.owner = options?.owner ?? "patch-scope";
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
    createWrapper: (original: Extract<TTarget[TKey], AnyFn>) => Extract<TTarget[TKey], AnyFn>
  ): boolean {
    if (this.restored || target == null) {
      return false;
    }
    const unpatch = PatchManager.patchMethod({
      target,
      key,
      owner: this.owner,
      factory: createWrapper,
      onError: this.onError,
    });
    if (!unpatch) {
      return false;
    }
    this.cleanups.push(unpatch);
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
    const unpatch = PatchManager.patchDescriptor({
      target,
      key,
      owner: this.owner,
      descriptor,
      onError: this.onError,
    });
    if (!unpatch) {
      return false;
    }
    this.cleanups.push(unpatch);
    return true;
  }

  patchStorage(storage: StorageLike | null | undefined, key: string, newValue: string | null): boolean {
    if (this.restored || storage == null) {
      return false;
    }
    const unpatch = PatchManager.patchStorage({
      storage,
      key,
      newValue,
      onError: this.onError,
    });
    if (!unpatch) {
      return false;
    }
    this.cleanups.push(unpatch);
    return true;
  }

  patchJsonStorageFields(
    storage: StorageLike | null | undefined,
    key: string,
    containerPath: readonly string[],
    fields: Record<string, unknown>
  ): boolean {
    if (this.restored || storage == null) {
      return false;
    }
    const unpatch = PatchManager.patchJsonStorageFields({
      storage,
      key,
      containerPath,
      fields,
      onError: this.onError,
    });
    if (!unpatch) {
      return false;
    }
    this.cleanups.push(unpatch);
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
