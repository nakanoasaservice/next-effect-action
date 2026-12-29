// Checked by `next build`: each case must stay a type error.
import { Effect, Layer, Schema } from "effect";
import { authedAction, CurrentUser, publicAction, Todos } from "./clients";
import { Unauthorized } from "./errors";

export const undeclaredHandlerError = authedAction.action(
  { name: "a", input: Schema.String },
  // @ts-expect-error
  (t) => Effect.flatMap(Todos, (x) => Effect.asVoid(x.create("u", t))),
);

export const serviceNotProvided = publicAction.action(
  { name: "b", input: Schema.String },
  // @ts-expect-error
  () => Effect.asVoid(CurrentUser),
);

export const wrongOutput = publicAction.action(
  { name: "c", input: Schema.String, output: Schema.Number },
  // @ts-expect-error
  () => Effect.succeed("x"),
);

export const outputNotDeclared = publicAction.action(
  { name: "d", input: Schema.String },
  // @ts-expect-error
  () => Effect.succeed({ id: 1 }),
);

export const undeclaredProvideError = publicAction.provide(
  CurrentUser,
  // @ts-expect-error
  Effect.fail(new Unauthorized()),
);

class ReservedValidation extends Schema.TaggedError<ReservedValidation>()(
  "ValidationError",
  {},
) {}
class ReservedInternal extends Schema.TaggedError<ReservedInternal>()(
  "InternalError",
  {},
) {}

export const reservedHandlerTag = publicAction.action(
  {
    name: "e",
    input: Schema.String,
    // @ts-expect-error
    errors: [ReservedValidation],
  },
  () => Effect.void,
);

export const reservedTagInUnion = publicAction.action(
  {
    name: "f",
    input: Schema.String,
    // @ts-expect-error
    errors: [Unauthorized, Schema.Union([Unauthorized, ReservedInternal])],
  },
  () => Effect.void,
);

export const reservedProvideTag = publicAction.provide(
  CurrentUser,
  Effect.succeed({ id: "u" }),
  {
    // @ts-expect-error
    errors: [ReservedInternal],
  },
);

export const undeclaredLayerError = publicAction.provide(
  // @ts-expect-error
  Layer.effect(CurrentUser, Effect.fail(new Unauthorized())),
);

export const layerDependencyNotProvided = publicAction.provide(
  // @ts-expect-error
  Layer.effect(
    CurrentUser,
    Effect.flatMap(CurrentUser, (user) => Effect.succeed(user)),
  ),
);

export const reservedLayerTag = publicAction.provide(
  // @ts-expect-error
  Layer.succeed(CurrentUser, { id: "u" }),
  { errors: [ReservedInternal] },
);

export const outputNotSendable = publicAction.action(
  {
    name: "g",
    input: Schema.String,
    // @ts-expect-error
    output: Schema.Struct({ a: Schema.Array(Schema.Option(Schema.String)) }),
  },
  () => Effect.never,
);

class NotSendable extends Schema.TaggedError<NotSendable>()("NotSendable", {
  at: Schema.DateTimeUtc,
}) {}

export const errorNotSendable = publicAction.action(
  {
    name: "h",
    input: Schema.String,
    // @ts-expect-error
    errors: [Unauthorized, NotSendable],
  },
  () => Effect.void,
);

// Must compile: everything here encodes to a value React can send.
class Entry extends Schema.Class<Entry>("Entry")({
  id: Schema.String.pipe(Schema.brand("EntryId")),
  at: Schema.Date,
  nickname: Schema.OptionFromNullOr(Schema.String),
  scores: Schema.ReadonlyMap(Schema.String, Schema.BigInt),
  extra: Schema.optional(Schema.Json),
}) {}

export const sendable = publicAction.action(
  { name: "i", input: Schema.String, output: Schema.Array(Entry) },
  () => Effect.never,
);
