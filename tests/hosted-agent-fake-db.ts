/**
 * An in-memory stand-in for the hosted-agent tables, shared by the
 * hosted-agent tests. Not a test file itself (the runner only picks up
 * *.test.ts).
 *
 * It models what the code relies on from Postgres, and nothing more:
 * - every statement is atomic, and a conditional UPDATE re-checks its WHERE
 *   on the row as it is at that moment (Postgres serialises concurrent
 *   updates of one row the same way);
 * - an interactive transaction that throws undoes its own writes only, so
 *   concurrent transactions interleave as they would under READ COMMITTED;
 * - the unique keys (HostedAgentGrant.orderId, the instance's
 *   (ownerEmail, agentSlug) and publicSlug), the CHECK
 *   0 <= messagesUsed <= messagesTotal, and the foreign keys to the instance.
 *
 * Raw SQL is recognised by the statements the code actually sends; an
 * unknown statement throws, so a changed query cannot pass silently.
 * Every statement yields to the event loop first, so Promise.all really
 * interleaves callers.
 */

export type InstanceRow = {
  id: string;
  ownerEmail: string;
  agentSlug: string;
  productId: string;
  messagesTotal: number;
  messagesUsed: number;
  publicSlug: string;
  publicEnabled: boolean;
  businessName: string;
  offer: string;
  details: string;
  tone: "saudi_friendly" | "formal_ar" | "english";
  handoffContact: string | null;
};

export type ProductRow = { id: string; slug: string; shop: { id: string; slug: string } };

type Undo = (() => void)[] | null;

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

function pick<T extends object>(row: T, select?: Record<string, unknown>): Partial<T> {
  if (!select) return { ...row };
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(select)) out[key] = (row as Record<string, unknown>)[key];
  return out as Partial<T>;
}

export class UniqueViolation extends Error {
  code = "P2002";
}

export function createFakeDb() {
  const state = {
    instances: new Map<string, InstanceRow>(),
    grants: new Map<string, { orderId: string; instanceId: string; messages: number }>(),
    daily: new Map<string, number>(),
    messages: [] as { id: string; instanceId: string; channel: string; conversationId: string; role: string; content: string; createdAt: Date }[],
    products: new Map<string, ProductRow>(),
    sql: [] as string[],
    seq: 0,
  };

  const checkInstance = (row: InstanceRow) => {
    if (row.messagesUsed < 0 || row.messagesUsed > row.messagesTotal || row.messagesTotal < 0) {
      throw new Error("check constraint HostedAgentInstance_messagesUsed_check violated");
    }
  };

  const byOwner = (ownerEmail: string, agentSlug: string) =>
    [...state.instances.values()].find((row) => row.ownerEmail === ownerEmail && row.agentSlug === agentSlug);

  /**
   * Applies a change to an instance, recording how to undo it. Counters are
   * undone by their delta, not by a snapshot: Postgres holds the row lock
   * until commit, so a rolled-back transaction removes only its own change,
   * never one a concurrent transaction made meanwhile.
   */
  function mutate(undo: Undo, row: InstanceRow, change: Partial<InstanceRow>) {
    const before = { ...row };
    Object.assign(row, change);
    try {
      checkInstance(row);
    } catch (error) {
      Object.assign(row, before);
      throw error;
    }
    undo?.push(() => {
      const r = row as Record<string, unknown>;
      const b = before as Record<string, unknown>;
      for (const key of Object.keys(change)) {
        const now = (change as Record<string, unknown>)[key];
        if (typeof now === "number") r[key] = (r[key] as number) - (now - (b[key] as number));
        else r[key] = b[key];
      }
    });
  }

  const dailyAdd = (undo: Undo, key: string, delta: number) => {
    state.daily.set(key, (state.daily.get(key) ?? 0) + delta);
    undo?.push(() => state.daily.set(key, (state.daily.get(key) ?? 0) - delta));
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  type FakeClient = any;

  function client(undo: Undo) {
    const db = {
      async $queryRaw(strings: TemplateStringsArray, ...values: unknown[]) {
        await tick();
        const sql = strings.join("?");
        state.sql.push(sql);
        if (sql.includes('INSERT INTO "HostedAgentInstance"')) {
          const [id, ownerEmail, agentSlug, productId, publicSlug] = values as string[];
          const existing = byOwner(ownerEmail, agentSlug);
          if (existing) return [{ id: existing.id }];
          if ([...state.instances.values()].some((row) => row.publicSlug === publicSlug)) throw new UniqueViolation("publicSlug");
          const row: InstanceRow = {
            id,
            ownerEmail,
            agentSlug,
            productId,
            messagesTotal: 0,
            messagesUsed: 0,
            publicSlug,
            publicEnabled: true,
            businessName: "",
            offer: "",
            details: "",
            tone: "saudi_friendly",
            handoffContact: null,
          };
          state.instances.set(id, row);
          undo?.push(() => state.instances.delete(id));
          return [{ id }];
        }
        if (sql.includes('INSERT INTO "HostedAgentDailyUsage"')) {
          const [instanceId, day, ceiling] = values as [string, string, number];
          if (!state.instances.has(instanceId)) throw new Error("foreign key violation");
          const key = `${instanceId}|${day}`;
          const count = state.daily.get(key);
          if (count === undefined || count < ceiling) {
            dailyAdd(undo, key, 1);
            return [{ count: state.daily.get(key)! }];
          }
          return [];
        }
        throw new Error(`fake db: unknown $queryRaw: ${sql}`);
      },

      async $executeRaw(strings: TemplateStringsArray, ...values: unknown[]) {
        await tick();
        const sql = strings.join("?");
        state.sql.push(sql);
        if (sql.includes('SET "messagesTotal" = "messagesTotal" +')) {
          const [n, id] = values as [number, string];
          const row = state.instances.get(id);
          if (!row) return 0;
          mutate(undo, row, { messagesTotal: row.messagesTotal + n });
          return 1;
        }
        if (sql.includes('SET "messagesUsed" = "messagesUsed" + 1')) {
          const [id] = values as [string];
          const row = state.instances.get(id);
          const needsPublic = sql.includes('"publicEnabled" = true');
          if (!row || !(row.messagesUsed < row.messagesTotal) || (needsPublic && !row.publicEnabled)) return 0;
          mutate(undo, row, { messagesUsed: row.messagesUsed + 1 });
          return 1;
        }
        if (sql.includes('SET "messagesUsed" = "messagesUsed" - 1')) {
          const [id] = values as [string];
          const row = state.instances.get(id);
          if (!row || !(row.messagesUsed > 0)) return 0;
          mutate(undo, row, { messagesUsed: row.messagesUsed - 1 });
          return 1;
        }
        if (sql.includes('UPDATE "HostedAgentDailyUsage" SET "count" = "count" - 1')) {
          const [instanceId, day] = values as [string, string];
          const key = `${instanceId}|${day}`;
          const count = state.daily.get(key);
          if (!count) return 0;
          dailyAdd(undo, key, -1);
          return 1;
        }
        if (sql.includes('DELETE FROM "HostedAgentMessage"')) {
          const [instanceId, , keep] = values as [string, string, number];
          const mine = state.messages
            .filter((m) => m.instanceId === instanceId)
            .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
          const drop = new Set(mine.slice(keep).map((m) => m.id));
          state.messages = state.messages.filter((m) => !drop.has(m.id));
          return drop.size;
        }
        throw new Error(`fake db: unknown $executeRaw: ${sql}`);
      },

      product: {
        async findUnique({ where, select }: { where: { id: string }; select?: Record<string, unknown> }) {
          await tick();
          const row = state.products.get(where.id);
          return row ? pick(row, select) : null;
        },
      },

      hostedAgentGrant: {
        async createMany({ data, skipDuplicates }: { data: { orderId: string; instanceId: string; messages: number }[]; skipDuplicates?: boolean }) {
          await tick();
          let count = 0;
          for (const grant of data) {
            if (!state.instances.has(grant.instanceId)) throw new Error("foreign key violation");
            if (state.grants.has(grant.orderId)) {
              if (skipDuplicates) continue;
              throw new UniqueViolation("orderId");
            }
            state.grants.set(grant.orderId, { ...grant });
            undo?.push(() => state.grants.delete(grant.orderId));
            count++;
          }
          return { count };
        },
      },

      hostedAgentInstance: {
        async findUnique({ where, select }: { where: Record<string, unknown>; select?: Record<string, unknown> }) {
          await tick();
          let row: InstanceRow | undefined;
          if (typeof where.id === "string") row = state.instances.get(where.id);
          else if (typeof where.publicSlug === "string") row = [...state.instances.values()].find((r) => r.publicSlug === where.publicSlug);
          else if (where.ownerEmail_agentSlug) {
            const key = where.ownerEmail_agentSlug as { ownerEmail: string; agentSlug: string };
            row = byOwner(key.ownerEmail, key.agentSlug);
          } else throw new Error("fake db: findUnique needs a unique key");
          return row ? pick(row, select) : null;
        },
        async findFirst({ where, select }: { where: { ownerEmail: string; agentSlug: string }; select?: Record<string, unknown> }) {
          await tick();
          const row = byOwner(where.ownerEmail, where.agentSlug);
          return row ? pick(row, select) : null;
        },
        async updateMany({ where, data }: { where: { ownerEmail: string; agentSlug: string }; data: Partial<InstanceRow> }) {
          await tick();
          if (typeof where.ownerEmail !== "string" || typeof where.agentSlug !== "string") {
            throw new Error("fake db: updateMany must be scoped to one owner");
          }
          const row = byOwner(where.ownerEmail, where.agentSlug);
          if (!row) return { count: 0 };
          if (data.publicSlug && [...state.instances.values()].some((r) => r !== row && r.publicSlug === data.publicSlug)) {
            throw new UniqueViolation("publicSlug");
          }
          mutate(undo, row, data);
          return { count: 1 };
        },
      },

      hostedAgentMessage: {
        async createMany({ data }: { data: { instanceId: string; channel: string; conversationId: string; role: string; content: string; createdAt: Date }[] }) {
          await tick();
          for (const m of data) state.messages.push({ id: `m${++state.seq}`, ...m });
          return { count: data.length };
        },
        async findMany({ where, take }: { where: { instanceId: string }; take: number }) {
          await tick();
          return state.messages
            .filter((m) => m.instanceId === where.instanceId)
            .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
            .slice(0, take);
        },
      },

      async $transaction<T>(arg: ((tx: FakeClient) => Promise<T>) | Promise<unknown>[]): Promise<T> {
        if (Array.isArray(arg)) return (await Promise.all(arg)) as T;
        const fn = arg;
        const log: (() => void)[] = [];
        try {
          return await fn(client(log));
        } catch (error) {
          for (const step of log.reverse()) step();
          throw error;
        }
      },
    };
    return db;
  }

  const prisma = client(null);

  function addInstance(row: Partial<InstanceRow> & { id: string; ownerEmail: string }): InstanceRow {
    const full: InstanceRow = {
      agentSlug: "customer-service",
      productId: "prod_pass",
      messagesTotal: 300,
      messagesUsed: 0,
      publicSlug: `slug_${row.id}_abcdefghijklmnop`,
      publicEnabled: true,
      businessName: "متجر ورد",
      offer: "باقات ورد طبيعي",
      details: "نعمل من ٩ الصبح إلى ١٠ الليل.",
      tone: "saudi_friendly",
      handoffContact: null,
      ...row,
    };
    state.instances.set(full.id, full);
    return full;
  }

  return { state, prisma, addInstance };
}
