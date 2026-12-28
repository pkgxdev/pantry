#!/usr/bin/env -S pkgx deno run -A

// adds a version to a project's versions.txt. Several publishes can do this at
// once, so the upload only happens if the file is still the one we read

// FIXME: libpkgx v0.19 changed deps.ts
import SemVer, { compare } from "https://deno.land/x/libpkgx@v0.18.1/src/utils/semver.ts"

const [version] = Deno.args
const bucket = env("BUCKET")
const key = `${env("DIRNAME")}/versions.txt`
const dryRun = Deno.env.get("DRY_RUN") === "true"
const tries = 20
const file = await Deno.makeTempFile()

for (let attempt = 1; attempt <= tries; attempt++) {
  const get = await s3api("get-object", "--query", "ETag", "--output", "text", file)
  // only a missing file starts a new list, any other failure would erase it
  const missing = get.err.includes("(NoSuchKey)")
  if (!get.success && !missing) fail(get.err)

  const versions = new Set(missing ? [] : Deno.readTextFileSync(file).trim().split("\n").filter(x => x))
  versions.add(version)
  const list = [...versions].map(x => new SemVer(x)).sort(compare).join("\n")
  console.log(list)

  if (dryRun) {
    console.log(`dry run, not uploading ${key}`)
    Deno.exit(0)
  }

  Deno.writeTextFileSync(file, list)
  const guard = missing ? ["--if-none-match", "*"] : ["--if-match", get.out.trim()]
  const put = await s3api("put-object", "--body", file, "--content-type", "text/plain", ...guard)
  if (put.success) Deno.exit(0)
  if (!/\((PreconditionFailed|ConditionalRequestConflict|NoSuchKey)\)/.test(put.err)) fail(put.err)

  console.log(`${key} changed while we were adding ${version}, reading it again`)
  await new Promise(done => setTimeout(done, Math.random() * 1000 * Math.min(attempt, 5)))
}

fail(`gave up on ${key} after ${tries} tries`)

async function s3api(command: string, ...args: string[]) {
  const { success, stdout, stderr } = await new Deno.Command("aws", {
    args: ["s3api", command, "--bucket", bucket, "--key", key, ...args],
  }).output()
  const text = (x: Uint8Array) => new TextDecoder().decode(x)
  return { success, out: text(stdout), err: text(stderr) }
}

function env(name: string): string {
  return Deno.env.get(name) || fail(`$${name} is not set`)
}

function fail(message: string): never {
  console.error(message)
  Deno.exit(1)
}
