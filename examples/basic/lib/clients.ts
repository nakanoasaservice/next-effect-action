import "server-only";
import { Context, Effect, Layer, ManagedRuntime } from "effect";
import { cookies } from "next/headers";
import { makeActionClient } from "@nakanoaas/next-effect-action/server";
import { TitleTaken, Unauthorized } from "./errors";

export class Todos extends Context.Service<
  Todos,
  {
    readonly create: (
      owner: string,
      title: string,
    ) => Effect.Effect<
      { id: number; title: string; createdAt: Date },
      TitleTaken
    >;
  }
>()("Todos") {}

const TodosLive = Layer.succeed(Todos, {
  create: (_owner, title) =>
    title === "taken"
      ? Effect.fail(new TitleTaken({ title }))
      : Effect.succeed({
          id: 1,
          title,
          createdAt: new Date("2026-12-29T00:00:00Z"),
        }),
});

export class CurrentUser extends Context.Service<
  CurrentUser,
  { readonly id: string }
>()("CurrentUser") {}

const authenticate = Effect.gen(function* () {
  const session = (yield* Effect.promise(() => cookies())).get(
    "session",
  )?.value;
  if (!session) return yield* new Unauthorized();
  return { id: session };
});

const runtime = ManagedRuntime.make(TodosLive);
export const publicAction = makeActionClient(runtime);
export const authedAction = publicAction.provide(CurrentUser, authenticate, {
  errors: [Unauthorized],
});
