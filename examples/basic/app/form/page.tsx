"use client";
import { useActionState } from "react";
import { submitTodo } from "../actions";

export default function Page() {
  const [state, submit, pending] = useActionState(submitTodo, null);
  return (
    <form action={submit}>
      <label>
        Title{" "}
        <input
          name="title"
          defaultValue={state?.result.ok === false ? state.title : ""}
        />
      </label>
      <label>
        Priority <input name="priority" defaultValue="1" />
      </label>
      <label>
        <input type="checkbox" name="tags[]" value="home" /> Home
      </label>
      <label>
        <input type="checkbox" name="tags[]" value="work" /> Work
      </label>
      <button disabled={pending}>Create todo</button>
      <output>{state && JSON.stringify(state.result)}</output>
    </form>
  );
}
