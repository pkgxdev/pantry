# Linking against `libprotobuf`

`libprotobuf` is built against one `abseil` line, and its bottles accept any
`abseil.io`. **Name the matching one yourself**, or `pkgx` picks the newest and
your link fails.

| `protobuf.dev`                                    | `abseil.io`     |
| ------------------------------------------------- | --------------- |
| 36.2.0, 37.1.0                                    | `^20260526`     |
| 36.0.0, 36.1.0                                    | `=20250512.1.0` |
| 35.1.0                                            | `~20250512`     |
| 23.0.0 to 24.1.0, 24.4.0, 25.0.0 to 35.0.0        | `~20250127.1`   |
| 22.5.0                                            | `~20230125`     |
| 24.2.0, 24.3.0, 37.0.0                            | none works      |

The `~` and `=` matter: `abseil` 20250127.2.0 and 20250512.2.0 are rebuilds
that lack symbols some of these need.

## In a recipe

```yaml
dependencies:
  # libprotobuf's file name carries its full version, so pin it exactly: a bare
  # `36.2.0` means `^36.2.0`
  protobuf.dev: =36.2.0
  abseil.io: ^20260526
  linux:
    gnu.org/gcc/libstdcxx: ^14
```

## Releases not listed

Each new build has a receipt naming the exact `abseil.io` it used:

```
https://dist.pkgx.dev/protobuf.dev/<platform>/<arch>/v<version>.receipt.json
```

## How this was measured

On linux arm64, December 2026: the loader (`ldd -r`) resolves every symbol of
`libprotobuf`, `libprotobuf-lite` and `libprotoc` with the `abseil` shown.
36.2.0 and 37.1.0 were also linked and run with `g++` and `clang++` on x86-64
and arm64.
