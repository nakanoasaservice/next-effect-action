// Calls the built app's Server Actions over real HTTP. Run after `next build`.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { globSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const port = 4701;
const next = fileURLToPath(import.meta.resolve("next/dist/bin/next"));
const root = fileURLToPath(new URL("..", import.meta.url));

const manifest = JSON.parse(
  readFileSync(`${root}/.next/server/server-reference-manifest.json`, "utf8"),
);
const ids = Object.fromEntries(
  Object.entries(manifest.node).map(([id, v]) => [v.exportedName, id]),
);

const server = spawn(process.execPath, [next, "start", "-p", `${port}`], {
  cwd: root,
  stdio: ["ignore", "pipe", "inherit"],
});
process.on("exit", () => server.kill());
await new Promise((resolve, reject) => {
  server.stdout.on("data", (d) => String(d).includes("Ready") && resolve());
  server.on("exit", () => reject(new Error("next start exited early")));
});

const call = async (name, args, session) => {
  const res = await fetch(`http://localhost:${port}/`, {
    method: "POST",
    redirect: "manual",
    headers: {
      "Next-Action": ids[name],
      "Content-Type": "text/plain;charset=UTF-8",
      ...(session ? { cookie: `session=${session}` } : {}),
    },
    body: JSON.stringify(args),
  });
  const line = (await res.text()).split("\n").find((l) => l.startsWith("1:"));
  return {
    redirect: res.headers.get("x-action-redirect"),
    result: line ? JSON.parse(line.slice(2)) : undefined,
  };
};
const check = async (label, fn) => {
  await fn();
  console.log("ok -", label);
};

await check("success: a Date arrives as a string", async () =>
  assert.deepEqual(
    (await call("createTodo", [{ title: "a", tags: ["x"] }], "u1")).result,
    {
      ok: true,
      value: { id: 1, title: "a", createdAt: "2026-12-29T00:00:00.000Z" },
    },
  ),
);
await check("signed out: Unauthorized wins over invalid input", async () =>
  assert.deepEqual((await call("createTodo", [{ title: "" }])).result, {
    ok: false,
    error: { _tag: "Unauthorized" },
  }),
);
await check("declared errors arrive with their fields", async () =>
  assert.deepEqual(
    (await call("createTodo", [{ title: "taken", tags: [] }], "u1")).result,
    { ok: false, error: { _tag: "TitleTaken", title: "taken" } },
  ),
);
await check("every input issue arrives with its path", async () => {
  const { error } = (
    await call("createTodo", [{ title: "", tags: ["a", 1] }], "u1")
  ).result;
  assert.equal(error._tag, "ValidationError");
  assert.deepEqual(
    error.issues.map((i) => i.path),
    [["title"], ["tags", "1"]],
  );
});
await check("defects expose only an id", async () => {
  const { error } = (await call("defect", [])).result;
  assert.deepEqual(Object.keys(error).sort(), ["_tag", "id"]);
  assert.equal(error._tag, "InternalError");
});
await check("redirect() works", async () =>
  assert.match((await call("go", [])).redirect, /^\/base/),
);
await check("cookies() do not mix between concurrent requests", async () => {
  // 100 at a time: macOS queues only 128 new connections and resets the rest.
  for (let start = 0; start < 500; start += 100) {
    const sessions = Array.from({ length: 100 }, (_, i) => `s${start + i}`);
    const rs = await Promise.all(sessions.map((s) => call("als", [], s)));
    rs.forEach(({ result }, i) =>
      assert.deepEqual(result.value, {
        before: sessions[i],
        after: sessions[i],
      }),
    );
  }
});
await check("effect stays out of the client bundle", () => {
  const hasEffect = (dir) =>
    globSync(`${root}/.next/${dir}/**/*.js`).some((f) =>
      readFileSync(f, "utf8").includes("~effect/"),
    );
  assert.equal(hasEffect("server"), true, "marker no longer matches effect");
  assert.equal(hasEffect("static"), false);
});

server.kill();
