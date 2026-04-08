import type { Memento } from 'vscode';
import * as vscode from 'vscode';

export interface ToolCallMetadata {
  providerId: string;
  modelId: string;
  toolName: string;
  input: object;
  responseId?: string;
}

interface SerializedCache {
  entries: Array<[string, unknown]>;
}

class MetadataCache {
  private readonly cache = new Map<string, unknown>();
  private dirty = false;

  constructor(private readonly maxSize = 1000) {}

  loadFromSerialized(data: SerializedCache): void {
    this.cache.clear();
    for (const [key, value] of data.entries ?? []) {
      if (this.cache.size >= this.maxSize) {
        break;
      }
      this.cache.set(key, value);
    }
    this.dirty = false;
  }

  toSerialized(): SerializedCache {
    return { entries: Array.from(this.cache.entries()) };
  }

  isDirty(): boolean {
    return this.dirty;
  }

  markClean(): void {
    this.dirty = false;
  }

  set(key: string, value: unknown): void {
    if (this.cache.size >= this.maxSize && !this.cache.has(key)) {
      const firstKey = this.cache.keys().next().value;
      if (firstKey) {
        this.cache.delete(firstKey);
      }
    }
    this.cache.set(key, value);
    this.dirty = true;
  }

  get(key: string): unknown {
    return this.cache.get(key);
  }

  delete(key: string): boolean {
    const result = this.cache.delete(key);
    if (result) {
      this.dirty = true;
    }
    return result;
  }

  clear(): void {
    if (this.cache.size > 0) {
      this.dirty = true;
    }
    this.cache.clear();
  }

  size(): number {
    return this.cache.size;
  }
}

const CACHE_STORAGE_PREFIX = 'code-llm-provider.cache.';
const CACHE_INDEX_KEY = 'code-llm-provider.cache.__index__';

export class CacheRegistry {
  private static caches = new Map<string, MetadataCache>();
  private static memento: Memento | undefined;
  private static persistentCacheNames = new Set<string>();

  static initialize(memento: Memento, defaultCacheNames: string[] = ['toolCallMetadata', 'openaiResponseId']): void {
    CacheRegistry.memento = memento;
    const persistedIndex = memento.get<string[]>(CACHE_INDEX_KEY, []);
    CacheRegistry.persistentCacheNames = new Set([...defaultCacheNames, ...persistedIndex]);

    for (const name of CacheRegistry.persistentCacheNames) {
      CacheRegistry.restoreCache(name);
    }
  }

  private static restoreCache(name: string): void {
    if (!CacheRegistry.memento) {
      return;
    }

    const serialized = CacheRegistry.memento.get<SerializedCache>(CACHE_STORAGE_PREFIX + name);
    if (serialized) {
      CacheRegistry.getCache(name).loadFromSerialized(serialized);
    }
  }

  static getCache(name: string, maxSize = 1000): MetadataCache {
    if (!CacheRegistry.caches.has(name)) {
      CacheRegistry.caches.set(name, new MetadataCache(maxSize));
    }
    return CacheRegistry.caches.get(name)!;
  }

  static markForPersistence(name: string): void {
    CacheRegistry.persistentCacheNames.add(name);
  }

  static async persistCache(name: string): Promise<void> {
    if (!CacheRegistry.memento || !CacheRegistry.persistentCacheNames.has(name)) {
      return;
    }

    const cache = CacheRegistry.caches.get(name);
    if (!cache || !cache.isDirty()) {
      return;
    }

    await CacheRegistry.memento.update(CACHE_STORAGE_PREFIX + name, cache.toSerialized());
    cache.markClean();
  }

  static async persistAll(): Promise<void> {
    if (!CacheRegistry.memento) {
      return;
    }

    await CacheRegistry.memento.update(CACHE_INDEX_KEY, Array.from(CacheRegistry.persistentCacheNames));
    await Promise.all(Array.from(CacheRegistry.persistentCacheNames).map((name) => CacheRegistry.persistCache(name)));
  }

  static clearCache(name: string): void {
    CacheRegistry.caches.get(name)?.clear();
  }

  static clearAll(): void {
    for (const cache of CacheRegistry.caches.values()) {
      cache.clear();
    }
  }
}

export function storeToolCallMetadata(callId: string, metadata: ToolCallMetadata): void {
  CacheRegistry.getCache('toolCallMetadata').set(callId, metadata);
}

export function storeOpenAIResponseId(responseId: string): void {
  CacheRegistry.getCache('openaiResponseId').set('lastResponseId', responseId);
}

export function getOpenAIResponseId(): string | undefined {
  return CacheRegistry.getCache('openaiResponseId').get('lastResponseId') as string | undefined;
}
