import "server-only";
import {
  Cause,
  Context,
  Data,
  Effect,
  Exit,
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

export interface ActionClient<R, Errors extends ErrorCodecs> {
  /**
   * Builds a service on every request and passes it to later `provide` calls
   * and to the handler. Plays the role middleware plays in other libraries.
   */
  provide<Id, S, const Es extends ErrorCodecs = readonly []>(
    key: Context.Key<Id, S>,
    make: Effect.Effect<S, Es[number]["Type"], R>,
    options?: { readonly errors?: Es },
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
      readonly output?: O;
      readonly errors?: Es;
    },
    handler: (
      input: I["Type"],
    ) => Effect.Effect<O["Type"], Es[number]["Type"], R>,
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

const makeClient = <R, Errors extends ErrorCodecs>(
  runtime: ManagedRuntime.ManagedRuntime<any, any>,
  wrap: (effect: Effect.Effect<any, any, any>) => Effect.Effect<any, any, any>,
  clientErrors: Errors,
): ActionClient<R, Errors> => ({
  provide: (key, make, options) =>
    makeClient(
      runtime,
      (effect) => wrap(Effect.provideServiceEffect(effect, key, make)),
      [...clientErrors, ...(options?.errors ?? [])] as any,
    ),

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
      const exit = await runtime.runPromiseExit(program(input));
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

      const error: InternalError = {
        _tag: "InternalError",
        id: crypto.randomUUID(),
      };
      console.error(
        `[action.${config.name}] ${error.id}`,
        Cause.pretty(exit.cause),
      );
      return { ok: false, error };
    };
  },
});

export const makeActionClient = <R, ER>(
  runtime: ManagedRuntime.ManagedRuntime<R, ER>,
): ActionClient<R, readonly []> => makeClient(runtime, (effect) => effect, []);
