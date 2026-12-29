# next-effect-action

Type-safe Next.js Server Actions for Effect 4, with no Effect code in the client bundle.

> Experimental. The API may change before 1.0.

```sh
npm install @nakanoaas/next-effect-action effect
```

## Usage

Create a client from a function that makes a `ManagedRuntime`. `provide` builds a service on every request, such as the signed-in user:

```ts
// lib/clients.ts
import "server-only";
import { makeActionClient } from "@nakanoaas/next-effect-action/server";

export const publicAction = makeActionClient(() =>
  ManagedRuntime.make(AppLive),
);
export const authedAction = publicAction.provide(CurrentUser, authenticate, {
  errors: [Unauthorized],
});
```

Define an action. An error that is not declared in `errors` is a type error:

```ts
// app/actions.ts
"use server";

export const createTodo = authedAction.action(
  {
    name: "createTodo",
    input: Schema.Struct({ title: Schema.NonEmptyString }),
    output: Schema.Struct({ id: Schema.Number, title: Schema.String }),
    errors: [TitleTaken],
  },
  Effect.fnUntraced(function* ({ title }) {
    const user = yield* CurrentUser;
    const todos = yield* Todos;
    return yield* todos.create(user.id, title);
  }),
);
```

Call it from a client component. The result is a plain value:

```ts
const result = await createTodo({ title });
if (result.ok) {
  result.value.id;
} else {
  result.error._tag; // "Unauthorized" | "TitleTaken" | "ValidationError" | "InternalError"
}
```

`ActionError<typeof createTodo>` from `@nakanoaas/next-effect-action/client` is the type of `result.error`, for a function that turns errors into messages. A `ValidationError` has `issues`, each with a `message` and a `path` such as `["tags", "1"]`. The messages are technical, so show users your own text based on `path`.

See [`examples/basic`](examples/basic) for the full app.

## Forms

Decode `FormData` with `Schema.fromFormData`, and add a function that takes the previous state for `useActionState`:

```ts
// app/actions.ts
"use server";

const createTodo = publicAction.action(
  {
    name: "createTodo",
    input: Schema.fromFormData(
      Schema.toCodecStringTree(
        Schema.Struct({ title: Schema.NonEmptyString, priority: Schema.Int }),
      ),
    ),
    // ...
  },
  // ...
);

export const submitTodo = async (_prev: unknown, form: FormData) =>
  createTodo(form);
```

```tsx
const [result, submit] = useActionState(submitTodo, null);
return <form action={submit}>...</form>;
```

Keep `submitTodo` in the `"use server"` file. The form then also works before JavaScript loads, which a function written in the client component does not.

- Name a field that can have several values `tags[]`, and call it `tags` in the schema. With the name `tags`, a single value is not decoded as an array. If none may be chosen, wrap it in `Schema.optional`.
- An empty text field arrives as `""`, not as a missing key, even if the schema makes it optional.
- A checkbox sends `"on"` or nothing, so decode it with `Schema.optional(Schema.Literal("on"))`.
- `Schema.toCodecStringTree` does not accept files. For a form with a file, leave it out and decode each field from a string. `Schema.FiniteFromString` rejects `"abc"` but reads an empty field as `0`, while `Schema.Int` inside `Schema.toCodecStringTree` rejects both.
- React empties the form after every submit. To keep the values after an error, return them from `submitTodo` and pass them to `defaultValue`, as [`examples/basic/app/form`](examples/basic/app/form/page.tsx) does. Next to `submitTodo`, `export type CreateTodoError = ActionError<typeof createTodo>` gives the page the error type.

## AI coding agents

The package includes this README and the example app, so an agent can read the documentation for the installed version. Paste this prompt into your agent:

```text
Add this section to AGENTS.md at the root of this project, or to CLAUDE.md if the project uses that instead:

## Server Actions

Write Next.js Server Actions with `@nakanoaas/next-effect-action`. Before you write or change one, read `node_modules/@nakanoaas/next-effect-action/README.md` and the code in `node_modules/@nakanoaas/next-effect-action/examples/basic`. They match the installed version, so follow them over what you remember.
```

## Behavior

- Steps run in this order: `provide`, input validation, handler, output encoding. Unauthenticated callers never see validation results.
- Outputs and declared errors are encoded with their schemas before they are returned. Fields that are not in `output` are dropped.
- An `output` or error whose encoded form React cannot send, such as `Schema.Option` or `Schema.DateTimeUtc`, is a type error. Use a schema that encodes to a plain value, such as `Schema.OptionFromNullOr` or `Schema.DateTimeUtcFromString`. For an error class you cannot change, declare your own error and map to it in the handler with `Effect.catchTag`. Two cases are not caught: class instances kept as they are (`Schema.toType(User)`), and `Schema.Unknown` or `Schema.Any`.
- A generic helper cannot take a schema as a type parameter and pass it to `output` or `errors`: it is a type error even for schemas that are fine. Call `action` with concrete schemas, and share logic through `provide` or a function used in the handlers. `input` has no such limit.
- `output` is required when the handler returns a value. Without it, returning a value is a type error; use `Effect.asVoid` to discard one.
- Anything unexpected becomes `InternalError { id }`. The details are logged with `console.error` under the same `id`. Pass `makeActionClient(runtime, { onInternalError: ({ id, action, cause }) => ... })` to log them elsewhere.
- Declared errors are returned without being logged. Log the ones you need to notice yourself, such as a database outage: `DbLive.pipe(Layer.tapError((e) => Effect.logError(e)))`.
- The runtime is created on the first call and kept. If its layers fail to build, that call returns `InternalError`, or the layer's own error if you declare it in `errors`, and the next call creates the runtime again. A layer error you forget to declare here is not a type error. You can also pass a `ManagedRuntime` you share with other code, but it does not recover: after a failed build, every later call fails too.
- `provide` also takes a layer: `client.provide(DbLive, { errors: [DbUnavailable] })`. It is built on every action call and released before the call returns, while the runtime's own layers are kept. Use it for connections on Cloudflare Workers, which cannot be reused across requests. Later `provide` calls can use its services: `client.provide(DbLive, ...).provide(CurrentUser, authenticateWithDb, ...)`.
- The `_tag`s `ValidationError` and `InternalError` are reserved. Declaring an error with one of them is a type error.
- `redirect()` and `notFound()` work when called inside `Effect.sync`. `Effect.try` and `Effect.tryPromise` catch them as ordinary errors.

## Requirements

Tested with Effect 4.2.2 and Next.js 16.5.3 (Turbopack, Node.js runtime). TypeScript needs `strict: true`.

## Development

```sh
pnpm install
pnpm build # the example uses the built package
pnpm check
pnpm test
pnpm test:example
```

## License

MIT
