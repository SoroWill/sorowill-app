/**
 * App plugin system (#1070): plugin loading, lifecycle management and a communication API
 * between the app and plugins.
 *
 * A plugin is a plain object with a unique `id`, a `name` and optional lifecycle hooks
 * (`onLoad`, `onEnable`, `onDisable`, `onUnload`). Plugins are registered with a
 * `PluginManager`, which drives their lifecycle and exposes a small message bus so the app
 * and plugins can talk to each other without importing one another.
 */

export type PluginStatus = 'registered' | 'loaded' | 'enabled' | 'disabled' | 'unloaded';

export interface PluginContext {
  /** The id of the plugin this context belongs to. */
  pluginId: string;
  /** Sends a message to every listener subscribed to `topic`. */
  emit: (topic: string, payload?: unknown) => void;
  /** Subscribes to `topic`; returns an unsubscribe function. */
  on: (topic: string, handler: PluginMessageHandler) => () => void;
  /** Reads a value from the shared plugin store. */
  get: <T = unknown>(key: string) => T | undefined;
  /** Writes a value to the shared plugin store. */
  set: (key: string, value: unknown) => void;
}

export type PluginMessageHandler = (payload: unknown, from: string) => void;

export interface Plugin {
  /** Unique, stable identifier for the plugin. */
  id: string;
  /** Human readable name. */
  name: string;
  /** Optional semver-ish version string. */
  version?: string;
  /** Called once when the plugin is loaded. */
  onLoad?: (context: PluginContext) => void | Promise<void>;
  /** Called when the plugin is enabled. */
  onEnable?: (context: PluginContext) => void | Promise<void>;
  /** Called when the plugin is disabled. */
  onDisable?: (context: PluginContext) => void | Promise<void>;
  /** Called when the plugin is unloaded; should release any resources it holds. */
  onUnload?: (context: PluginContext) => void | Promise<void>;
}

export interface PluginRecord {
  plugin: Plugin;
  status: PluginStatus;
}

export class PluginError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PluginError';
  }
}

/**
 * Loads, tracks and drives the lifecycle of plugins, and provides the message bus and shared
 * store used for app <-> plugin communication.
 */
export class PluginManager {
  private readonly records = new Map<string, PluginRecord>();
  private readonly listeners = new Map<string, Set<PluginMessageHandler>>();
  private readonly store = new Map<string, unknown>();

  /** Registers a plugin. Throws if a plugin with the same id is already registered. */
  register(plugin: Plugin): void {
    if (!plugin || typeof plugin.id !== 'string' || plugin.id.trim() === '') {
      throw new PluginError('Plugin must have a non-empty string id');
    }
    if (this.records.has(plugin.id)) {
      throw new PluginError(`Plugin "${plugin.id}" is already registered`);
    }
    this.records.set(plugin.id, { plugin, status: 'registered' });
  }

  /** Registers and loads a plugin in one step. */
  async load(plugin: Plugin): Promise<void> {
    this.register(plugin);
    await this.loadById(plugin.id);
  }

  /** Runs the plugin's `onLoad` hook and marks it loaded. */
  async loadById(id: string): Promise<void> {
    const record = this.require(id);
    if (record.status !== 'registered' && record.status !== 'unloaded') {
      throw new PluginError(`Plugin "${id}" cannot be loaded from status "${record.status}"`);
    }
    await record.plugin.onLoad?.(this.contextFor(id));
    record.status = 'loaded';
  }

  /** Enables a loaded (or disabled) plugin, running its `onEnable` hook. */
  async enable(id: string): Promise<void> {
    const record = this.require(id);
    if (record.status !== 'loaded' && record.status !== 'disabled') {
      throw new PluginError(`Plugin "${id}" cannot be enabled from status "${record.status}"`);
    }
    await record.plugin.onEnable?.(this.contextFor(id));
    record.status = 'enabled';
  }

  /** Disables an enabled plugin, running its `onDisable` hook. */
  async disable(id: string): Promise<void> {
    const record = this.require(id);
    if (record.status !== 'enabled') {
      throw new PluginError(`Plugin "${id}" cannot be disabled from status "${record.status}"`);
    }
    await record.plugin.onDisable?.(this.contextFor(id));
    record.status = 'disabled';
  }

  /** Unloads a plugin, running its `onUnload` hook and dropping its subscriptions. */
  async unload(id: string): Promise<void> {
    const record = this.require(id);
    if (record.status === 'unloaded') return;
    await record.plugin.onUnload?.(this.contextFor(id));
    record.status = 'unloaded';
    this.removePluginListeners(id);
  }

  /** Unloads every registered plugin, newest first. */
  async unloadAll(): Promise<void> {
    const ids = [...this.records.keys()].reverse();
    for (const id of ids) {
      await this.unload(id);
    }
  }

  /** Current status of a plugin, or `undefined` when it is not registered. */
  status(id: string): PluginStatus | undefined {
    return this.records.get(id)?.status;
  }

  /** All registered plugins with their status. */
  list(): PluginRecord[] {
    return [...this.records.values()];
  }

  /** Sends a message on `topic` to every subscriber. */
  emit(topic: string, payload?: unknown, from = 'app'): void {
    const handlers = this.listeners.get(topic);
    if (!handlers) return;
    for (const handler of [...handlers]) {
      handler(payload, from);
    }
  }

  /** Subscribes to `topic`; returns an unsubscribe function. */
  on(topic: string, handler: PluginMessageHandler): () => void {
    let handlers = this.listeners.get(topic);
    if (!handlers) {
      handlers = new Set();
      this.listeners.set(topic, handlers);
    }
    handlers.add(handler);
    return () => {
      handlers?.delete(handler);
      if (handlers && handlers.size === 0) this.listeners.delete(topic);
    };
  }

  /** Reads a value from the shared store. */
  get<T = unknown>(key: string): T | undefined {
    return this.store.get(key) as T | undefined;
  }

  /** Writes a value to the shared store. */
  set(key: string, value: unknown): void {
    this.store.set(key, value);
  }

  private require(id: string): PluginRecord {
    const record = this.records.get(id);
    if (!record) throw new PluginError(`Plugin "${id}" is not registered`);
    return record;
  }

  private contextFor(pluginId: string): PluginContext {
    return {
      pluginId,
      emit: (topic, payload) => this.emit(topic, payload, pluginId),
      on: (topic, handler) => {
        const wrapped: PluginMessageHandler = (payload, from) => handler(payload, from);
        const unsubscribe = this.on(topic, wrapped);
        this.pluginListeners.set(pluginId, [
          ...(this.pluginListeners.get(pluginId) ?? []),
          { topic, handler: wrapped, unsubscribe },
        ]);
        return unsubscribe;
      },
      get: (key) => this.get(key),
      set: (key, value) => this.set(key, value),
    };
  }

  private readonly pluginListeners = new Map<
    string,
    { topic: string; handler: PluginMessageHandler; unsubscribe: () => void }[]
  >();

  private removePluginListeners(pluginId: string): void {
    const entries = this.pluginListeners.get(pluginId);
    if (!entries) return;
    for (const entry of entries) entry.unsubscribe();
    this.pluginListeners.delete(pluginId);
  }
}

/** Convenience factory for a fresh manager. */
export function createPluginManager(): PluginManager {
  return new PluginManager();
}
