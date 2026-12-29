// Imported by client components: must not import `effect`.

export interface ValidationError {
  readonly _tag: "ValidationError";
  readonly issues: ReadonlyArray<{
    readonly path: ReadonlyArray<string>;
    readonly message: string;
  }>;
}

/** An unexpected failure. Details stay in the server log under the same `id`. */
export interface InternalError {
  readonly _tag: "InternalError";
  readonly id: string;
}

export type ActionResult<A, E> =
  | { readonly ok: true; readonly value: A }
  | { readonly ok: false; readonly error: E | ValidationError | InternalError };

export type ActionError<F> = F extends (
  ...args: any
) => Promise<ActionResult<any, infer E>>
  ? E | ValidationError | InternalError
  : never;

/** Makes an action throw its (plain) `error` on failure, e.g. for TanStack Query's `mutationFn`. */
export const unwrap =
  <Args extends ReadonlyArray<any>, A, E>(
    action: (...args: Args) => Promise<ActionResult<A, E>>,
  ) =>
  async (...args: Args): Promise<A> => {
    const result = await action(...args);
    if (result.ok) return result.value;
    throw result.error;
  };
