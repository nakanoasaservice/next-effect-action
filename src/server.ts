import "server-only";
import {
  Cause,
  Context,
  Data,
  Effect,
  Exit,
  Layer,
  ManagedRuntime,
  Option,
  Schema,
  SchemaIssue,
} from "effect";
import { unstable_rethrow } from "next/navigation";
import type { ActionResult, InternalError, ValidationError } from "./client.ts";

type Codec = Schema.ConstraintCodec<any, any, never, never>;
type ErrorCodec = Schema.ConstraintCodec<
  { readonly _tag: string },
  any,
  never,
  never
>;
type ErrorCodecs = ReadonlyArray<ErrorCodec>;

type ReservedTag = (ValidationError | InternalError)["_tag"];

/** Clients could not tell a declared error with a built-in `_tag` from the built-in error. */
type NoReservedTags<Es extends ErrorCodecs> = {
  readonly [K in keyof Es]: [
    Extract<
      Es[K]["Encoded"] extends { readonly _tag: infer Tag } ? Tag : never,
      ReservedTag
    >,
  ] extends [never]
    ? Es[K] & SendableSchema<Es[K]>
    : "This _tag is reserved for a built-in error";
};

/**
 * TypeScript lets an effect that returns a value pass as `Effect<void>`, which
 * would silently drop the value. It does not for `Effect<void | undefined>`.
 */
type Returned<A> = [void] extends [A] ? A | undefined : A;

/** `T` with every part that React cannot send to the client replaced by a message. */
type Sendable<T> = unknown extends T
  ? T
  : T extends
        | string
        | number
        | bigint
        | boolean
        | null
        | undefined
        | void
        | Date
        | Blob
        | FormData
        | ArrayBuffer
        | ArrayBufferView
    ? T
    : T extends symbol | ((...args: any) => any)
      ? NotSendable
      : T extends ReadonlyMap<infer K, infer V>
        ? ReadonlyMap<Sendable<K>, Sendable<V>>
        : T extends ReadonlySet<infer A>
          ? ReadonlySet<Sendable<A>>
          : T extends ReadonlyArray<infer A>
            ? ReadonlyArray<Sendable<A>>
            : [keyof T & symbol] extends [never]
              ? { readonly [K in keyof T]: Sendable<T[K]> }
              : NotSendable;
type NotSendable = "React cannot send this value to the client";

type SendableSchema<S extends Codec> = [S["Encoded"]] extends [
  Sendable<S["Encoded"]>,
]
  ? unknown
  : "The encoded value cannot be sent to the client. Use a schema that encodes to a plain value, such as OptionFromNullOr";

type AnyRuntime = ManagedRuntime.ManagedRuntime<any, any>;
type GetRuntime = () => Promise<Exit.Exit<AnyRuntime, unknown>>;

export interface ActionClientOptions {
  /**
   * Called for every `InternalError` instead of `console.error`. `id` is the one
   * the client receives. Must not throw.
   */
  readonly onInternalError?: (details: {
    readonly id: string;
    /** The `name` of the action. */
    readonly action: string;
    readonly cause: Cause.Cause<unknown>;
  }) => void;
}

export interface ActionClient<R, Errors extends ErrorCodecs> {
  /**
   * Builds the layer on every action call and releases it before the call
   * returns. For services that must not outlive a request, such as a database
   * connection on Cloudflare Workers.
   */
  provide<A, const Es extends ErrorCodecs = readonly []>(
    layer: Layer.Layer<A, Es[number]["Type"], R>,
    options?: { readonly errors?: Es & NoReservedTags<Es> },
  ): ActionClient<R | A, readonly [...Errors, ...Es]>;

  /**
   * Builds a service on every request and passes it to later `provide` calls
   * and to the handler. Plays the role middleware plays in other libraries.
   */
  provide<Id, S, const Es extends ErrorCodecs = readonly []>(
    key: Context.Key<Id, S>,
    make: Effect.Effect<S, Es[number]["Type"], R>,
    options?: { readonly errors?: Es & NoReservedTags<Es> },
  ): ActionClient<R | Id, readonly [...Errors, ...Es]>;

  /** Creates a Server Action. Errors not declared in `errors` are type errors. */
  action<
    I extends Codec,
    O extends Codec = Schema.Void,
    const Es extends ErrorCodecs = readonly [],
  >(
    config: {
      readonly name: string;
      readonly input: I;
      /** Required when the handler returns a value. */
      readonly output?: O & SendableSchema<O>;
      readonly errors?: Es & NoReservedTags<Es>;
    },
    handler: (
      input: I["Type"],
    ) => Effect.Effect<Returned<O["Type"]>, Es[number]["Type"], R>,
  ): (
    input: I["Encoded"],
  ) => Promise<
    ActionResult<O["Encoded"], [...Errors, ...Es][number]["Encoded"]>
  >;
}

class InvalidInput extends Data.TaggedError("InvalidInput")<{
  readonly issue: SchemaIssue.Issue;
}> {}

const formatIssue = SchemaIssue.makeFormatterStandardSchemaV1();

const toValidationError = (issue: SchemaIssue.Issue): ValidationError => ({
  _tag: "ValidationError",
  issues: formatIssue(issue).issues.map((i) => ({
    path: (i.path ?? []).map((p) => String(typeof p === "object" ? p.key : p)),
    message: i.message,
  })),
});

/**
 * A ManagedRuntime keeps returning the failure of its first layer build, so the
 * next call creates another. The failed build has already released its resources.
 */
const recreateOnFailure = (make: () => AnyRuntime): GetRuntime => {
  let current: ReturnType<GetRuntime> | undefined;
  const build = Effect.suspend(() => {
    const runtime = make();
    return Effect.as(runtime.contextEffect, runtime);
  });
  return () =>
    (current ??= Effect.runPromiseExit(build).then((exit) => {
      if (Exit.isFailure(exit)) current = undefined;
      return exit;
    }));
};

const makeClient = <R, Errors extends ErrorCodecs>(
  getRuntime: GetRuntime,
  onInternalError: NonNullable<ActionClientOptions["onInternalError"]>,
  wrap: (effect: Effect.Effect<any, any, any>) => Effect.Effect<any, any, any>,
  clientErrors: Errors,
): ActionClient<R, Errors> => ({
  provide: (...args: ReadonlyArray<any>) => {
    const [provideTo, options] = Layer.isLayer(args[0])
      ? [
          // `local`: build it even if the runtime already holds the same layer.
          Effect.provide(args[0] as Layer.Layer<any, any, any>, {
            local: true,
          }),
          args[1],
        ]
      : [Effect.provideServiceEffect(args[0], args[1]), args[2]];
    return makeClient<any, any>(
      getRuntime,
      onInternalError,
      (effect) => wrap(provideTo(effect)),
      [...clientErrors, ...(options?.errors ?? [])],
    );
  },

  action: (config, handler) => {
    const decode = Schema.decodeUnknownEffect(config.input, { errors: "all" });
    const encodeOutput = Schema.encodeUnknownEffect(
      config.output ?? Schema.Void,
    );
    const encodeError = Schema.encodeUnknownExit(
      Schema.Union([...clientErrors, ...(config.errors ?? [])]),
    );

    // Input is validated after `provide`, so unauthenticated callers never see validation results.
    const program = (input: unknown) =>
      wrap(
        decode(input).pipe(
          Effect.mapError((e) => new InvalidInput({ issue: e.issue })),
          Effect.flatMap(
            handler as (input: any) => Effect.Effect<any, any, any>,
          ),
          Effect.flatMap((value) => Effect.orDie(encodeOutput(value))),
        ),
      ).pipe(Effect.withSpan(`action.${config.name}`));

    return async (input) => {
      const runtime = await getRuntime();
      const exit = Exit.isSuccess(runtime)
        ? await runtime.value.runPromiseExit(program(input))
        : runtime;
      if (Exit.isSuccess(exit)) return { ok: true, value: exit.value };

      // Rethrow so that redirect() and notFound() reach Next.js.
      for (const reason of exit.cause.reasons) {
        if (Cause.isDieReason(reason)) unstable_rethrow(reason.defect);
      }

      const failure = Option.getOrUndefined(Cause.findErrorOption(exit.cause));
      if (failure instanceof InvalidInput)
        return { ok: false, error: toValidationError(failure.issue) };
      if (failure !== undefined) {
        const encoded = encodeError(failure);
        if (Exit.isSuccess(encoded))
          return { ok: false, error: encoded.value as any };
      }

      const id = crypto.randomUUID();
      onInternalError({ id, action: config.name, cause: exit.cause });
      return { ok: false, error: { _tag: "InternalError", id } };
    };
  },
});

/**
 * Pass a function to have the runtime created on the first call, and created
 * again if its layers fail to build. A ManagedRuntime passed directly is used
 * as is: once its layers fail to build, every later call fails too.
 */
export const makeActionClient = <R, ER>(
  runtime:
    | ManagedRuntime.ManagedRuntime<R, ER>
    | (() => ManagedRuntime.ManagedRuntime<R, ER>),
  options?: ActionClientOptions,
): ActionClient<R, readonly []> =>
  makeClient(
    typeof runtime === "function"
      ? recreateOnFailure(runtime)
      : () => Promise.resolve(Exit.succeed(runtime)),
    options?.onInternalError ??
      (({ id, action, cause }) =>
        console.error(`[action.${action}] ${id}`, Cause.pretty(cause))),
    (effect) => effect,
    [],
  );
