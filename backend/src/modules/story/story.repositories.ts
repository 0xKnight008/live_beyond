import { StoryGraph, StorySnapshotData, StoryState } from './story-graph.types';

/** 仓储抽象：M1 提供内存实现，M2 换 PostgreSQL 实现（表见 sql/schema.sql）。 */
export interface ScriptRepository {
  save(graph: StoryGraph): Promise<void>;
  get(scriptId: string, version: string): Promise<StoryGraph | null>;
  listAll(): Promise<StoryGraph[]>;
}

export interface SnapshotRepository {
  save(snapshot: StorySnapshotData): Promise<void>;
  listByInstance(instanceId: string): Promise<StorySnapshotData[]>;
}

export interface StoryInstanceRecord {
  instanceId: string;
  userId: string;
  scriptId: string;
  version: string;
  currentNode: string;
  facts: StoryState;
  relations: StoryState;
  characterIds: string[];
}

export interface StoryInstanceRepository {
  save(instance: StoryInstanceRecord): Promise<void>;
  get(instanceId: string): Promise<StoryInstanceRecord | null>;
}

export class InMemoryScriptRepository implements ScriptRepository {
  private store = new Map<string, StoryGraph>();
  async save(graph: StoryGraph): Promise<void> {
    this.store.set(`${graph.scriptId}@${graph.version}`, graph);
  }
  async get(scriptId: string, version: string): Promise<StoryGraph | null> {
    return this.store.get(`${scriptId}@${version}`) ?? null;
  }
  async listAll(): Promise<StoryGraph[]> {
    return [...this.store.values()];
  }
}

export class InMemorySnapshotRepository implements SnapshotRepository {
  private store: StorySnapshotData[] = [];
  async save(s: StorySnapshotData): Promise<void> {
    this.store.push(s);
  }
  async listByInstance(instanceId: string): Promise<StorySnapshotData[]> {
    return this.store.filter((s) => s.instanceId === instanceId);
  }
}

export class InMemoryStoryInstanceRepository implements StoryInstanceRepository {
  private store = new Map<string, StoryInstanceRecord>();
  async save(i: StoryInstanceRecord): Promise<void> {
    this.store.set(i.instanceId, i);
  }
  async get(id: string): Promise<StoryInstanceRecord | null> {
    return this.store.get(id) ?? null;
  }
}
