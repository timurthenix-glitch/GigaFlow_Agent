import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { UserRecord } from "./types.ts";

/**
 * Простое persistent-хранилище: один JSON на пользователя, атомарная запись,
 * последовательная очередь операций на пользователя. Никаких внешних зависимостей.
 */
export class JsonStore {
  readonly dataDir: string;
  private readonly cache = new Map<number, UserRecord>();
  private readonly queues = new Map<number, Promise<void>>();
  private readonly now: () => Date;

  constructor(
    dataDir: string,
    now: () => Date = () => new Date(),
  ) {
    this.dataDir = dataDir;
    this.now = now;
  }

  userFile(userId: number): string {
    if (!Number.isSafeInteger(userId) || userId <= 0) {
      throw new TypeError("userId must be a positive safe integer");
    }
    return path.join(this.dataDir, "users", `${userId}.json`);
  }

  private emptyRecord(): UserRecord {
    const timestamp = this.now().toISOString();
    return {
      version: 1,
      profile: null,
      days: {},
      customProducts: {},
      createdAt: timestamp,
      updatedAt: timestamp,
    };
  }

  private normalize(raw: unknown, fallback: UserRecord): UserRecord {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return fallback;
    const data = raw as Record<string, unknown>;
    const asObject = (value: unknown): Record<string, never> =>
      typeof value === "object" && value !== null && !Array.isArray(value)
        ? (value as Record<string, never>)
        : {};
    return {
      version: 1,
      profile:
        typeof data.profile === "object" && data.profile !== null && !Array.isArray(data.profile)
          ? (data.profile as UserRecord["profile"])
          : null,
      days: asObject(data.days),
      customProducts: asObject(data.customProducts),
      createdAt: typeof data.createdAt === "string" ? data.createdAt : fallback.createdAt,
      updatedAt: typeof data.updatedAt === "string" ? data.updatedAt : fallback.updatedAt,
    };
  }

  private async load(userId: number): Promise<UserRecord> {
    const cached = this.cache.get(userId);
    if (cached) return cached;
    let parsed: unknown;
    try {
      parsed = JSON.parse(await readFile(this.userFile(userId), "utf8"));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        const fresh = this.emptyRecord();
        this.cache.set(userId, fresh);
        return fresh;
      }
      throw error;
    }
    const record = this.normalize(parsed, this.emptyRecord());
    this.cache.set(userId, record);
    return record;
  }

  private async save(userId: number, data: UserRecord): Promise<void> {
    const file = this.userFile(userId);
    await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    const temp = `${file}.${randomUUID()}.tmp`;
    try {
      await writeFile(temp, `${JSON.stringify(data, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
      await rename(temp, file);
    } catch (error) {
      await rm(temp, { force: true }).catch(() => undefined);
      throw error;
    }
  }

  private enqueue<T>(userId: number, task: () => Promise<T>): Promise<T> {
    const previous = this.queues.get(userId) ?? Promise.resolve();
    const run = previous.then(task, task);
    this.queues.set(
      userId,
      run.then(
        () => undefined,
        () => undefined,
      ),
    );
    return run;
  }

  /** Чтение с копированием: читатель не может случайно изменить кэш. */
  async read<T>(userId: number, reader: (data: Readonly<UserRecord>) => T): Promise<T> {
    return this.enqueue(userId, async () => {
      const data = await this.load(userId);
      return structuredClone(reader(data));
    });
  }

  /**
   * Транзакция: мутатор работает с копией, запись на диск происходит только после
   * успешного завершения. Если мутатор бросил ошибку, кэш и файл не меняются.
   */
  async transact<T>(userId: number, mutator: (draft: UserRecord) => T): Promise<T> {
    return this.enqueue(userId, async () => {
      const current = await this.load(userId);
      const draft = structuredClone(current);
      const result = await mutator(draft);
      draft.updatedAt = this.now().toISOString();
      await this.save(userId, draft);
      this.cache.set(userId, draft);
      return structuredClone(result);
    });
  }
}
