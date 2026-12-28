// needs versitygw (a local S3) and aws on PATH:
//   pkgx +versity.com/versitygw +aws.amazon.com/cli deno test -A .github/scripts

import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts"

const script = new URL("./add-version.ts", import.meta.url).pathname
const tmp = Deno.makeTempDirSync()
const port = 20000 + Math.floor(Math.random() * 20000)
const realAws = run("sh", ["-c", "command -v aws"]).out.trim()
const env: Record<string, string> = {
  AWS_ACCESS_KEY_ID: "test",
  AWS_SECRET_ACCESS_KEY: "testtest",
  AWS_REGION: "us-east-1",
  AWS_ENDPOINT_URL: `http://127.0.0.1:${port}`,
  BUCKET: "bkt",
}

// an `aws` that lets another publish in just before the first upload
Deno.mkdirSync(`${tmp}/race`)
Deno.writeTextFileSync(`${tmp}/race/aws`, `#!/bin/bash
if [[ "$*" == *put-object* && ! -e "$MARK" ]]; then
  printf %s "$RIVAL" > "$MARK"
  "${realAws}" s3api put-object --bucket "$BUCKET" --key "$DIRNAME/versions.txt" --body "$MARK" >/dev/null
fi
exec "${realAws}" "$@"
`, { mode: 0o755 })

function run(cmd: string, args: string[], extra: Record<string, string> = {}) {
  const { code, stdout, stderr } = new Deno.Command(cmd, { args, env: extra }).outputSync()
  const text = (x: Uint8Array) => new TextDecoder().decode(x)
  return { code, out: text(stdout), err: text(stderr) }
}

const publish = (dir: string, version: string, extra: Record<string, string> = {}) =>
  run(script, [version], { ...env, DIRNAME: dir, ...extra })

const race = (dir: string, rival: string) =>
  ({ PATH: `${tmp}/race:${Deno.env.get("PATH")}`, MARK: `${tmp}/${dir}.mark`, RIVAL: rival })

function s3(command: string, dir: string, ...args: string[]) {
  return run(realAws, ["s3api", command, "--bucket", "bkt", "--key", `${dir}/versions.txt`, ...args], env)
}

function list(dir: string) {
  const out = `${tmp}/${dir}.got`
  assertEquals(s3("get-object", dir, out).code, 0)
  return Deno.readTextFileSync(out)
}

function seed(dir: string, body: string) {
  Deno.writeTextFileSync(`${tmp}/seed`, body)
  assertEquals(s3("put-object", dir, "--body", `${tmp}/seed`).code, 0)
}

Deno.test("add-version", async t => {
  Deno.mkdirSync(`${tmp}/data/bkt`, { recursive: true })
  const server = new Deno.Command("versitygw", {
    args: ["--port", `127.0.0.1:${port}`, "posix", `${tmp}/data`],
    env: { ROOT_ACCESS_KEY: "test", ROOT_SECRET_KEY: "testtest" },
    stdout: "null",
    stderr: "null",
  }).spawn()

  try {
    for (let i = 0; ; i++) {
      try {
        await (await fetch(env.AWS_ENDPOINT_URL)).body?.cancel()
        break
      } catch (err) {
        if (i > 300) throw err
        await new Promise(done => setTimeout(done, 100))
      }
    }

    await t.step("starts the list for a new package", () => {
      assertEquals(publish("new", "1.0.0").code, 0)
      assertEquals(list("new"), "1.0.0")
    })

    await t.step("merges in version order, as text", () => {
      seed("merge", "1.0.0\n10.0.0")
      assertEquals(publish("merge", "2.0.0").code, 0)
      assertEquals(list("merge"), "1.0.0\n2.0.0\n10.0.0")
      assertEquals(s3("head-object", "merge", "--query", "ContentType", "--output", "text").out.trim(), "text/plain")
    })

    await t.step("keeps a version published while it was working", () => {
      seed("race", "1.0.0")
      assertEquals(publish("race", "2.0.0", race("race", "1.0.0\n3.0.0")).code, 0)
      assertEquals(list("race"), "1.0.0\n2.0.0\n3.0.0")
    })

    await t.step("keeps a first version published while it was working", () => {
      assertEquals(publish("first", "2.0.0", race("first", "3.0.0")).code, 0)
      assertEquals(list("first"), "2.0.0\n3.0.0")
    })

    await t.step("fails, rather than starting over, when the read fails", () => {
      const rv = publish("broken", "1.0.0", { BUCKET: "no-such-bucket" })
      assertEquals(rv.code, 1)
      assert(rv.err.includes("NoSuchBucket"), rv.err)
    })

    await t.step("uploads nothing on a dry run", () => {
      seed("dry", "1.0.0")
      const rv = publish("dry", "2.0.0", { DRY_RUN: "true" })
      assertEquals(rv.code, 0)
      assert(rv.out.includes("1.0.0\n2.0.0"), rv.out)
      assertEquals(list("dry"), "1.0.0")
    })
  } finally {
    server.kill()
    await server.status
    Deno.removeSync(tmp, { recursive: true })
  }
})
