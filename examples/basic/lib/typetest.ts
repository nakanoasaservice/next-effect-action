// Checked by `next build`: each case must stay a type error.
import { Effect, Schema } from "effect";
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

export const undeclaredProvideError = publicAction.provide(
  CurrentUser,
  // @ts-expect-error
  Effect.fail(new Unauthorized()),
);
