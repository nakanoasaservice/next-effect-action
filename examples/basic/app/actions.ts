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

const createTodoFromForm = publicAction.action(
  {
    name: "createTodoFromForm",
    input: Schema.fromFormData(
      Schema.toCodecStringTree(
        Schema.Struct({
          title: Schema.NonEmptyString,
          priority: Schema.Int,
          tags: Schema.optional(Schema.Array(Schema.String)),
        }),
      ),
    ),
    output: Schema.Struct({
      title: Schema.String,
      priority: Schema.Number,
      tags: Schema.Array(Schema.String),
    }),
    errors: [TitleTaken],
  },
  Effect.fnUntraced(function* ({ title, priority, tags = [] }) {
    const todos = yield* Todos;
    yield* todos.create("guest", title);
    return { title, priority, tags };
  }),
);

// useActionState passes the previous state first. React empties the form after
// every submit, so return what the page needs to fill it again.
export const submitTodo = async (_prev: unknown, form: FormData) => {
  const title = form.get("title");
  return {
    result: await createTodoFromForm(form),
    title: typeof title === "string" ? title : "",
  };
};
