# @query-farm/vgi-worker-runtime

The browser (`worker:`) transport runtime for **VGI workers** — the JS/TS
worker-side of DuckDB-WASM's SharedArrayBuffer (SAB) channel. This is the shared
counterpart to the page-side bridge in `@haybarn/haybarn-wasm` and the Rust
`vgi::wasm_worker!` macro: every browser VGI worker depends on it, so the
transport glue lives here once instead of being vendored per worker.

Two worker kinds, both served over the same SAB ring:

| Worker | You write | You use from here |
| --- | --- | --- |
| **Rust → wasm** (emscripten) | Rust + `vgi::wasm_worker!` | `wasm/vgi_worker_lib.js`, `wasm/vgi_worker_pre.js`, `wasm/vgi-worker-boot.js` |
| **TypeScript** (no wasm) | TS + `@query-farm/vgi` | `ts/sab` (`openChannel`/`serveChannel`), `ts/ts-worker-boot.js` |

## Compatibility

These files implement one wire protocol with three independent implementers —
the engine stubs (`@haybarn/haybarn-wasm`), this worker runtime, and the Rust
`vgi` crate's ring calls. They agree on the SAB ring layout (`vgi_sab_abi.hpp`)
and the `vgi_worker_*` export names. Pin a version of this package alongside a
compatible `@haybarn/haybarn-wasm` engine; the ring layout is stable, so normal
minor bumps are additive.

---

## Rust → wasm workers

Your Rust crate registers functions and calls the SDK macro, which emits the
canonical exports (`vgi_worker_init`, `vgi_worker_serve_sab_slot`,
`vgi_worker_serve_pool`):

```rust
// lib.rs of your `crate-type = ["staticlib"]` worker crate
fn build() -> vgi::Worker { /* register_scalar / register_table / … */ }
vgi::wasm_worker! { build = build }
```

At **emcc link time** the module needs this package's `--js-library` (the ring
ops) and `--pre-js` (per-pthread SAB injection). A shell `build.sh` can fetch
them from the CDN pinned to a version — no `node_modules` required:

```sh
V=0.1.0
base="https://cdn.jsdelivr.net/npm/@query-farm/vgi-worker-runtime@$V/wasm"
curl -sSfO "$base/vgi_worker_lib.js"
curl -sSfO "$base/vgi_worker_pre.js"
curl -sSfO "$base/vgi-worker-boot.js"

emcc your_worker.a \
  --js-library vgi_worker_lib.js \
  --pre-js vgi_worker_pre.js \
  -sMODULARIZE=1 -sEXPORT_NAME=VgiWorker \
  -pthread -sPTHREAD_POOL_SIZE=4 -sSHARED_MEMORY=1 \
  -sEXPORTED_FUNCTIONS=_main,_vgi_worker_init,_vgi_worker_serve_sab_slot,_vgi_worker_serve_pool,_malloc,_free \
  -sEXPORTED_RUNTIME_METHODS=HEAPU8,PThread,stringToNewUTF8 \
  -sEXIT_RUNTIME=0 -sALLOW_MEMORY_GROWTH=1 \
  -o vgi_worker.js
```

Ship `vgi_worker.js`, `vgi_worker.wasm`, and `vgi-worker-boot.js` together (all
same-named, next to each other). Attach from SQL with
`ATTACH 'worker:<url>/vgi-worker-boot.js' (TYPE vgi)`. The boot is **generic** —
it loads `./vgi_worker.js`, injects the SAB into each serve pthread, calls
`vgi_worker_init` if present, then `vgi_worker_serve_pool`. It also handles
cross-origin hosting (a worker served from a CDN/object store on a different
origin than the page): the bridge spawns it from a same-origin blob and the boot
resolves the module + `.wasm` against the original URL.

`EXPORT_NAME=VgiWorker` and the module filename `vgi_worker.js` are the canonical
identity the boot expects — keep them.

## TypeScript workers

A TS worker serves the SAB channel directly (no emscripten). Author it with the
`@query-farm/vgi` TS SDK and this package's SAB primitives:

```ts
// your-worker.ts (bundled to ESM as `ts-worker-mod.js`)
import { openChannel, serveChannel } from "@query-farm/vgi-worker-runtime/ts/sab";
import { buildVgiProtocol, defineTableFunction /* … */ } from "@query-farm/vgi/core";

// … define your functions and a VGI protocol serve fn …

self.addEventListener("message", (e) => {
  const d = e.data;
  if (d?.type !== "vgi-init") return;
  const ch = openChannel(d.buffer, d.offset);
  serveChannel(ch, async (readable, writable) => {
    // hand the channel's byte stream to your @query-farm/vgi protocol server
  });
  self.postMessage({ type: "vgi-ready" });
});
```

`openChannel(buffer, offset)` reads the delivered SAB header into a `Channel`;
`serveChannel(ch, serveFn)` runs your protocol server over the channel's ring
(see `examples/sab-worker` in the `@query-farm/vgi` repo for a full worker,
including one-sub-Worker-per-slot true parallelism).

Ship the built ESM bundle as `ts-worker-mod.js` next to
`ts/ts-worker-boot.js` from this package, and attach with
`ATTACH 'worker:<url>/ts-worker-boot.js' (TYPE vgi)`. `ts-worker-boot.js` is the
classic-Worker shim the bridge spawns: it buffers the `vgi-init` message and
dynamic-imports `./ts-worker-mod.js` (ESM keeps `import.meta`, which the SDK's
Arrow dependency needs).

## Package layout

```
wasm/vgi_worker_lib.js     emcc --js-library : SAB ring ops
wasm/vgi_worker_pre.js     emcc --pre-js     : per-pthread SAB injection
wasm/vgi-worker-boot.js    Web Worker boot   : loads the module, serves (cross-origin aware)
ts/sab.{ts,js,d.ts}        openChannel / serveChannel : SAB channel primitives
ts/ts-worker-boot.js       classic-Worker shim for TS workers
```
