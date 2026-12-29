"use server";
import { Effect, Schema } from "effect";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { authedAction, CurrentUser, publicAction, Todos } from "../lib/clients";
import { TitleTaken } from "../lib/errors";

export const createTodo = authedAction.action(
  {
    name: "createTodo",
    input: Schema.Struct({
      title: Schema.NonEmptyString,
      tags: Schema.Array(Schema.String),
    }),
    output: Schema.Struct({
      id: Schema.Number,
      title: Schema.String,
      createdAt: Schema.DateFromString,
    }),
    errors: [TitleTaken],
  },
  Effect.fnUntraced(function* ({ title }) {
    const user = yield* CurrentUser;
    const todos = yield* Todos;
    return yield* todos.create(user.id, title);
  }),
);

export const defect = publicAction.action(
  { name: "defect", input: Schema.Void },
  () => Effect.die(new Error("secret db password")),
);
export const go = publicAction.action({ name: "go", input: Schema.Void }, () =>
  Effect.sync(() => redirect("/base")),
);
export const als = authedAction.action(
  {
    name: "als",
    input: Schema.Void,
    output: Schema.Struct({ before: Schema.String, after: Schema.String }),
  },
  Effect.fnUntraced(function* () {
    const user = yield* CurrentUser;
    yield* Effect.sleep("20 millis");
    yield* Effect.yieldNow;
    const c = yield* Effect.promise(() => cookies());
    return { before: user.id, after: c.get("session")?.value ?? "LOST" };
  }),
);
