#!/usr/bin/env -S pkgx deno^1 run --ext=ts --allow-read --allow-write --allow-env --allow-run=pkgx

// Run in the build job. Collects what publish uploads beside the bottle into
// ./extras: the source tarball brewkit downloaded (pantry#3755), and a receipt
// of the dependency versions the build resolved (pantry#765).

const need = (key: string) => {
  const value = Deno.env.get(key)
  if (!value) throw new Error(`${key} is not set`)
  return value
}

const project = need("PROJECT")
const version = need("VERSION")
const slug = `${project.replaceAll("/", "__")}-${version}`

await Deno.mkdir("extras", { recursive: true })

/// source: brewkit names it `<project, with ∕ for />-<version><extname>`.
/// There's none for git clones or `distributable: ~`
const stem = `${project.replaceAll("/", "∕")}-${version}`
let source: { file: string, sha256: string } | null = null
let names: string[] = []
try {
  names = [...Deno.readDirSync("srcs")].filter((e) => e.isFile).map((e) => e.name)
} catch (err) {
  if (!(err instanceof Deno.errors.NotFound)) throw err
}
const name = names.find((n) => n === stem || n.startsWith(`${stem}.`))
if (name) {
  // the mirror key is shared by every platform, so it must be the same file
  const recipe = await Deno.readTextFile(`projects/${project}/package.yml`)
  if (/https?:\S*\{\{\s*hw\./.test(recipe)) {
    console.log("source differs per platform, not mirroring it")
  } else {
    // the same extname brewkit uses to build the mirror URL it falls back to
    const ext = name.slice(stem.length)
    await Deno.copyFile(`srcs/${name}`, `extras/source${ext}`)
    const bytes = await Deno.readFile(`srcs/${name}`)
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))
    const sha256 = [...digest].map((b) => b.toString(16).padStart(2, "0")).join("")
    source = { file: `v${version}${ext}`, sha256 }
  }
}

/// receipt: ask pkgx for exactly what the build script asked for, which
/// includes the default compiler
const script = await Deno.readTextFile(`builds/${slug}.sh`)
const line = script.match(/^\s*eval "\$\(CLICOLOR_FORCE=1 \S+ (.*)\)"$/m)?.[1] ?? ""
const specs = [...line.matchAll(/"(\+[^"]+)"/g)].map((m) => m[1])
const deps: Record<string, string> = {}
if (specs.length) {
  const { success, stdout } = await new Deno.Command("pkgx", {
    args: ["--json=v2", ...specs],
    stderr: "inherit",
  }).output()
  if (!success) throw new Error(`pkgx could not resolve ${specs.join(" ")}`)
  const { pkgs } = JSON.parse(new TextDecoder().decode(stdout))
  for (const key of Object.keys(pkgs).sort()) deps[key] = pkgs[key].version
}

const receipt = {
  project,
  version,
  platform: need("PLATFORM"),
  arch: need("ARCH"),
  pantry: Deno.env.get("GITHUB_SHA") ?? null,
  run: Deno.env.get("GITHUB_RUN_ID") ?? null,
  source,
  deps,
}
await Deno.writeTextFile("extras/receipt.json", JSON.stringify(receipt, null, 2) + "\n")
console.log(receipt)

const output = Deno.env.get("GITHUB_OUTPUT")
if (output) {
  const artifact = `extras-${need("PLATFORM")}-${need("ARCH")}-${slug}`
  await Deno.writeTextFile(output, `artifact=${artifact}\n`, { append: true })
}
