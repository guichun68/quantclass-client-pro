import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import vm from "node:vm"
import ts from "typescript"

const source = readFileSync(
	new URL("../src/main/lib/tokenStore.ts", import.meta.url),
	"utf8",
)
const { outputText } = ts.transpileModule(source, {
	compilerOptions: {
		module: ts.ModuleKind.CommonJS,
		target: ts.ScriptTarget.ES2022,
		esModuleInterop: true,
	},
})
const valid = "valid-access"
const initial = { access_token: "expired-access", refresh_token: "refresh" }
const ok = () =>
	Response.json({
		success: true,
		access_token: valid,
		refresh_token: "rotated",
	})

function harness(fetch) {
	const timers = new Map()
	const events = []
	let file = null
	const exports = {}
	vm.runInNewContext(outputText, {
		exports,
		Date,
		AbortSignal,
		fetch,
		setTimeout(fn, delay) {
			const timer = { unref() {} }
			timers.set(timer, { fn, delay })
			return timer
		},
		clearTimeout(timer) {
			timers.delete(timer)
		},
		require(name) {
			switch (name) {
				case "node:fs/promises":
					return {
						async writeFile(_, value) {
							file = value
						},
						async rm() {
							file = null
						},
					}
				case "node:path":
					return { join: (...parts) => parts.join("/") }
				case "@/main/utils/wiston.js":
					return { warn() {}, info() {}, error() {} }
				case "@/main/vars.js":
					return { BASE_URL: "https://example.invalid" }
				case "electron":
					return {
						app: { getPath: () => "/test" },
						safeStorage: {
							isEncryptionAvailable: () => true,
							encryptString: (s) => s,
						},
						BrowserWindow: {
							getAllWindows: () => [
								{
									isDestroyed: () => false,
									webContents: { send: (event) => events.push(event) },
								},
							],
						},
					}
				case "jwt-decode":
					return {
						jwtDecode: (token) => ({
							exp:
								Math.floor(Date.now() / 1000) +
								(token === "expired-access" ? -10 : 7200),
						}),
					}
				default:
					throw new Error(name)
			}
		},
	})
	return {
		store: exports.tokenStore,
		timers,
		events,
		file: () => file,
		async retryAfter(delay) {
			const [[timer, entry]] = timers
			assert.equal(entry.delay, delay)
			timers.delete(timer)
			entry.fn()
			await exports.tokenStore.getAccessToken({ force: true })
		},
	}
}

test("network, HTTP 503 and invalid response back off, then recover with rotated credentials", async () => {
	let calls = 0
	const h = harness(async () => {
		switch (++calls) {
			case 1:
				throw new TypeError("DNS resolution failed")
			case 2:
				return new Response(null, { status: 503 })
			case 3:
				return new Response("bad gateway")
			default:
				return ok()
		}
	})
	await h.store.setTokens(initial)
	assert.equal(await h.store.getAccessToken(), null)
	assert.equal(await h.store.getAccessToken({ force: true }), null)
	assert.equal(calls, 1)
	await h.retryAfter(5000)
	await h.retryAfter(10000)
	assert.equal(h.file(), "refresh")
	assert.deepEqual(h.events, [])
	await h.retryAfter(20000)
	assert.equal(await h.store.getAccessToken(), valid)
	assert.equal(h.file(), "rotated")
	assert.equal(h.timers.size, 0)
})

test("ambiguous HTTP 403 preserves credentials", async () => {
	const h = harness(async () => new Response(null, { status: 403 }))
	await h.store.setTokens(initial)
	assert.equal(await h.store.getAccessToken(), null)
	assert.equal(h.file(), "refresh")
	assert.equal(h.timers.size, 1)
	assert.deepEqual(h.events, [])
})

test("refresh HTTP 401 clears credentials and broadcasts once", async () => {
	let calls = 0
	const h = harness(async () => {
		calls++
		return new Response(null, { status: 401 })
	})
	await h.store.setTokens(initial)
	await Promise.all([h.store.getAccessToken(), h.store.getAccessToken()])
	assert.equal(calls, 1)
	assert.equal(h.file(), null)
	assert.deepEqual(h.events, ["auth:session-invalid"])
	assert.equal(h.timers.size, 0)
})

test("manual logout cancels backoff even when server is unreachable", async () => {
	const h = harness(async () => {
		throw new Error("offline")
	})
	await h.store.setTokens(initial)
	await h.store.getAccessToken()
	await h.store.logout()
	assert.equal(h.timers.size, 0)
	assert.equal(h.file(), null)
})

test("an in-flight refresh cannot overwrite a new login", async () => {
	let complete
	const h = harness(
		() =>
			new Promise((resolve) => {
				complete = resolve
			}),
	)
	await h.store.setTokens(initial)
	const stale = h.store.getAccessToken()
	await h.store.setTokens({ access_token: valid, refresh_token: "new-session" })
	complete(ok())
	assert.equal(await stale, null)
	assert.equal(h.file(), "new-session")
	assert.equal(await h.store.getAccessToken(), valid)
})

function requestHarness(getAccessToken, fetch) {
	const source = readFileSync(
		new URL("../src/main/utils/request.ts", import.meta.url),
		"utf8",
	)
	const { outputText } = ts.transpileModule(source, {
		compilerOptions: {
			module: ts.ModuleKind.CommonJS,
			target: ts.ScriptTarget.ES2022,
		},
	})
	const exports = {}
	vm.runInNewContext(outputText, {
		exports,
		fetch,
		Headers,
		URLSearchParams,
		ArrayBuffer,
		Uint8Array,
		require(name) {
			switch (name) {
				case "@/main/lib/tokenStore.js":
					return { tokenStore: { getAccessToken } }
				case "@/main/vars.js":
					return { BASE_URL: "https://example.invalid" }
				default:
					throw new Error(name)
			}
		},
	})
	return exports
}

test("business HTTP 401 retries once with renewed access token", async () => {
	const tokens = []
	const request = requestHarness(
		async ({ force } = {}) => (force ? "new" : "old"),
		async (_url, { headers }) => {
			tokens.push(headers.get("Authorization"))
			return tokens.length === 1
				? new Response(null, { status: 401 })
				: Response.json({ ok: true })
		},
	)
	assert.deepEqual(await request.get("/data"), { ok: true })
	assert.deepEqual(tokens, ["Bearer old", "Bearer new"])
})

test("business HTTP 401 during backoff does not retry or end the session", async () => {
	let sends = 0
	const request = requestHarness(
		async ({ force } = {}) => (force ? null : "old"),
		async () => {
			sends++
			return new Response(null, { status: 401 })
		},
	)
	await assert.rejects(request.get("/data"), { status: 401 })
	assert.equal(sends, 1)
})
