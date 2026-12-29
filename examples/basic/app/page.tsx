"use client";
import type { ActionError } from "@nakanoaas/next-effect-action/client";
import { useState, useTransition } from "react";
import { als, createTodo, defect, go } from "./actions";

const message = (e: ActionError<typeof createTodo>): string => {
  switch (e._tag) {
    case "Unauthorized":
      return "Please sign in";
    case "TitleTaken":
      return `"${e.title}" is already taken`;
    case "ValidationError":
      return e.issues.map((i) => i.message).join();
    case "InternalError":
      return `Error ID: ${e.id}`;
  }
};

export default function Page() {
  const [text, setText] = useState("");
  const [pending, start] = useTransition();
  const create = () =>
    start(async () => {
      const r = await createTodo({ title: "a", tags: [] });
      setText(r.ok ? r.value.createdAt.toUpperCase() : message(r.error));
    });
  const show = (action: () => Promise<unknown>) => () =>
    start(async () => setText(JSON.stringify(await action())));

  return (
    <main>
      <button disabled={pending} onClick={create}>
        Create todo
      </button>
      <button disabled={pending} onClick={show(defect)}>
        Defect
      </button>
      <button disabled={pending} onClick={show(go)}>
        Redirect
      </button>
      <button disabled={pending} onClick={show(als)}>
        Read cookies
      </button>
      <p>{text}</p>
    </main>
  );
}
