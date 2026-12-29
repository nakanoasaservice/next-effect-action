import { Cause, Context, Effect, Layer, ManagedRuntime, Schema } from "effect";
import { redirect } from "next/navigation";
import { afterEach, expect, test, vi } from "vite-plus/test";
import { makeActionClient } from "./server.ts";

vi.mock("server-only", () => ({}));

class Pool extends Context.Service<Pool, number>()("Pool") {}
class Db extends Context.Service<Db, { readonly attempt: number }>()("Db") {}

/** Opens a pool in one layer, then fails to connect in another until `succeedsAt`. */
const flakyDb = (succeedsAt: number) => {
  const pools = { opened: 0, closed: 0 };
  const pool = Layer.effect(
    Pool,
    Effect.acquireRelease(
      Effect.sync(() => ++pools.opened),
      () => Effect.sync(() => pools.closed++),
    ),
  );
  const db = Layer.effect(
    Db,
    Effect.gen(function* () {
      const attempt = yield* Pool;
      yield* Effect.sleep("5 millis");
      if (attempt < succeedsAt) return yield* Effect.fail("ECONNREFUSED");
      return { attempt };
    }),
  );
  const layer = Layer.provide(db, pool);
  return { pools, make: () => ManagedRuntime.make(layer) };
};

const readAttempt = { name: "db", input: Schema.Void, output: Schema.Number };
const internalError = {
  ok: false,
  error: { _tag: "InternalError", id: expect.any(String) },
};

afterEach(() => vi.restoreAllMocks());

test("a runtime function recovers from a failed layer build", async () => {
  const { pools, make } = flakyDb(3);
  const action = makeActionClient(make, {
    onInternalError: () => {},
  }).action(readAttempt, () => Effect.map(Db, (db) => db.attempt));

  // Concurrent calls share one build, and a failed build closes its pool.
  expect(await Promise.all([action(), action(), action()])).toEqual([
    internalError,
    internalError,
    internalError,
  ]);
  expect(pools).toEqual({ opened: 1, closed: 1 });

  expect(await action()).toEqual(internalError);
  expect(pools).toEqual({ opened: 2, closed: 2 });

  // A successful build is kept.
  expect(await action()).toEqual({ ok: true, value: 3 });
  expect(await action()).toEqual({ ok: true, value: 3 });
  expect(pools).toEqual({ opened: 3, closed: 2 });
});

test("a runtime function that throws is an InternalError, then recovers", async () => {
  const { make } = flakyDb(1);
  let calls = 0;
  const causes: Array<string> = [];
  const action = makeActionClient(
    () => {
      if (++calls === 1) throw new Error("DATABASE_URL is not set");
      return make();
    },
    { onInternalError: ({ cause }) => causes.push(Cause.pretty(cause)) },
  ).action(readAttempt, () => Effect.map(Db, (db) => db.attempt));

  expect(await action()).toEqual(internalError);
  expect(causes).toEqual([expect.stringContaining("DATABASE_URL is not set")]);
  expect(await action()).toEqual({ ok: true, value: 1 });
});

test("onInternalError replaces console.error, also after provide", async () => {
  const consoleError = vi.spyOn(console, "error").mockReturnValue();
  const onInternalError = vi.fn();
  const defect = new Error("secret");
  const result = await makeActionClient(ManagedRuntime.make(Layer.empty), {
    onInternalError,
  })
    .provide(Db, Effect.succeed({ attempt: 0 }))
    .action({ name: "boom", input: Schema.Void }, () => Effect.die(defect))();

  expect(result).toEqual(internalError);
  expect(onInternalError).toHaveBeenCalledExactlyOnceWith({
    id: !result.ok && result.error._tag === "InternalError" && result.error.id,
    action: "boom",
    cause: expect.anything(),
  });
  expect(Cause.squash(onInternalError.mock.calls[0]![0].cause)).toBe(defect);
  expect(consoleError).not.toHaveBeenCalled();
});

test("console.error is the default", async () => {
  const consoleError = vi.spyOn(console, "error").mockReturnValue();
  await makeActionClient(ManagedRuntime.make(Layer.empty)).action(
    { name: "boom", input: Schema.Void },
    () => Effect.die(new Error("secret")),
  )();
  expect(consoleError).toHaveBeenCalledExactlyOnceWith(
    expect.stringMatching(/^\[action\.boom\] [0-9a-f-]{36}$/),
    expect.stringContaining("secret"),
  );
});

class Down extends Schema.TaggedError<Down>()("Down", {}) {}

/** The runtime keeps `Pool`; `db` opens a connection that depends on it. */
const perCallDb = (options?: { readonly failFirst: boolean }) => {
  const log: Array<string> = [];
  let pools = 0;
  let connections = 0;
  const db = Layer.effect(
    Db,
    Effect.acquireRelease(
      Effect.gen(function* () {
        const pool = yield* Pool;
        const attempt = ++connections;
        yield* Effect.sleep("5 millis");
        if (options?.failFirst && attempt === 1) return yield* new Down();
        log.push(`open ${pool}-${attempt}`);
        return { attempt };
      }),
      ({ attempt }) => Effect.sync(() => log.push(`close ${attempt}`)),
    ),
  );
  const pool = Layer.sync(Pool, () => ++pools);
  return { log, db, pool };
};

test("provide(layer) builds per call and keeps the runtime's layers", async () => {
  const { log, db, pool } = perCallDb();
  const action = makeActionClient(() => ManagedRuntime.make(pool))
    .provide(db, { errors: [Down] })
    .provide(
      Context.Service<"Doubled", number>("Doubled"),
      Effect.map(Db, (d) => d.attempt * 2),
    )
    .action(readAttempt, () => Effect.map(Db, (d) => d.attempt));

  expect(await action()).toEqual({ ok: true, value: 1 });
  expect(log).toEqual(["open 1-1", "close 1"]);

  const results = await Promise.all([action(), action(), action()]);
  expect(results.map((r) => r.ok && r.value)).toEqual([2, 3, 4]);
  expect(log.filter((l) => l.startsWith("open 1-"))).toHaveLength(4);
  expect(log.filter((l) => l.startsWith("close"))).toHaveLength(4);
});

test("provide(layer) builds again even if the runtime holds the same layer", async () => {
  const { log, db, pool } = perCallDb();
  const action = makeActionClient(() =>
    ManagedRuntime.make(Layer.provideMerge(db, pool)),
  )
    .provide(db, { errors: [Down] })
    .action(readAttempt, () => Effect.map(Db, (d) => d.attempt));

  expect(await action()).toEqual({ ok: true, value: 2 });
  expect(await action()).toEqual({ ok: true, value: 3 });
  expect(log.filter((l) => l.startsWith("close"))).toEqual([
    "close 2",
    "close 3",
  ]);
});

test("provide(layer) releases after a defect and a redirect", async () => {
  const { log, db, pool } = perCallDb();
  const client = makeActionClient(() => ManagedRuntime.make(pool), {
    onInternalError: () => {},
  }).provide(db, { errors: [Down] });

  await client.action({ name: "die", input: Schema.Void }, () =>
    Effect.die("boom"),
  )();
  await expect(
    client.action({ name: "go", input: Schema.Void }, () =>
      Effect.sync(() => redirect("/next")),
    )(),
  ).rejects.toThrow("NEXT_REDIRECT");
  expect(log).toEqual(["open 1-1", "close 1", "open 1-2", "close 2"]);
});

test("a declared layer error reaches the client", async () => {
  const { db, pool } = perCallDb({ failFirst: true });
  const action = makeActionClient(() => ManagedRuntime.make(pool))
    .provide(db, { errors: [Down] })
    .action(readAttempt, () => Effect.map(Db, (d) => d.attempt));

  expect(await action()).toEqual({ ok: false, error: { _tag: "Down" } });
  expect(await action()).toEqual({ ok: true, value: 2 });
});

test("a declared error of the runtime's own layer reaches the client unlogged", async () => {
  let builds = 0;
  const seen: Array<string> = [];
  const db = Layer.effect(
    Db,
    Effect.suspend(() =>
      ++builds === 1 ? Effect.fail(new Down()) : Effect.succeed({ attempt: 2 }),
    ),
  ).pipe(Layer.tapError((e) => Effect.sync(() => seen.push(e._tag))));
  const onInternalError = vi.fn();
  const action = makeActionClient(() => ManagedRuntime.make(db), {
    onInternalError,
  }).action({ ...readAttempt, errors: [Down] }, () =>
    Effect.map(Db, (db) => db.attempt),
  );

  expect(await action()).toEqual({ ok: false, error: { _tag: "Down" } });
  expect(onInternalError).not.toHaveBeenCalled();
  expect(seen).toEqual(["Down"]);
  expect(await action()).toEqual({ ok: true, value: 2 });
});
