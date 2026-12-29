# next-effect-action

Type-safe Next.js Server Actions for Effect 4, with no Effect code in the client bundle.

> Experimental. Not published to npm yet, and the API may change.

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

- Name a field that can have several values `tags[]`. With `tags`, a single value is not decoded as an array.
- A checkbox sends `"on"` or nothing, so decode it with `Schema.optional(Schema.Literal("on"))`.
- `Schema.toCodecStringTree` does not accept files. For a form with a file, leave it out and decode each field from a string. `Schema.FiniteFromString` rejects `"abc"` but reads an empty field as `0`.
- React empties the form after every submit. To keep the values after an error, return them from `submitTodo` and pass them to `defaultValue`, as [`examples/basic/app/form`](examples/basic/app/form/page.tsx) does.

## Behavior

- Steps run in this order: `provide`, input validation, handler, output encoding. Unauthenticated callers never see validation results.
- Outputs and declared errors are encoded with their schemas before they are returned. Fields that are not in `output` are dropped.
- An `output` or error whose encoded form React cannot send, such as `Schema.Option` or `Schema.DateTimeUtc`, is a type error. Use a schema that encodes to a plain value, such as `Schema.OptionFromNullOr` or `Schema.DateTimeUtcFromString`. Two cases are not caught: class instances kept as they are (`Schema.toType(User)`), and `Schema.Unknown` or `Schema.Any`.
- `output` is required when the handler returns a value. Without it, returning a value is a type error; use `Effect.asVoid` to discard one.
- Anything unexpected becomes `InternalError { id }`. The details are logged with `console.error` under the same `id`. Pass `makeActionClient(runtime, { onInternalError: ({ id, action, cause }) => ... })` to log them elsewhere.
- The runtime is created on the first call and kept. If its layers fail to build, that call returns `InternalError` and the next one creates the runtime again. You can also pass a `ManagedRuntime` you share with other code, but it does not recover: after a failed build, every later call fails too.
- `provide` also takes a layer: `client.provide(DbLive, { errors: [DbUnavailable] })`. It is built on every action call and released before the call returns, while the runtime's own layers are kept. Use it for connections on Cloudflare Workers, which cannot be reused across requests.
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
