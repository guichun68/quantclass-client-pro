/**
 * quantclass-client
 * Copyright (c) 2025 量化小讲堂
 *
 * Licensed under the Business Source License 1.1 (BUSL-1.1).
 * Additional Use Grant: None
 * Change Date: 2028-08-22 | Change License: GPL-3.0-or-later
 * See the LICENSE file and https://mariadb.com/bsl11/
 */

import fs from "node:fs/promises"
import path from "node:path"
import logger from "@/main/utils/wiston.js"
import { BASE_URL } from "@/main/vars.js"
import type {
	AccessTokenJwtPayload,
	AccessTokenStorage,
	AuthRefreshResponse,
} from "@/shared/types/auth.js"
import { BrowserWindow, app, safeStorage } from "electron"
import { jwtDecode } from "jwt-decode"

const REFRESH_TOKEN_FILE = "refresh-token.enc"

// -- 临近过期阈值
const NEAR_EXPIRE_MS = 20 * 60 * 1000
const REFRESH_TIMEOUT_MS = 15_000
const REFRESH_RETRY_MIN_MS = 5_000
const REFRESH_RETRY_MAX_MS = 5 * 60 * 1000

const decodeJwtExp = (token: string): number | null => {
	try {
		const payload = jwtDecode<AccessTokenJwtPayload>(token)
		return typeof payload.exp === "number" ? payload.exp : null
	} catch {
		return null
	}
}

const formatErrorWithCause = (error: unknown): string => {
	const message = error instanceof Error ? error.message : String(error)
	if (!(error instanceof Error) || error.cause == null) return message
	const cause =
		error.cause instanceof Error ? error.cause.message : String(error.cause)
	return `${message} | cause: ${cause}`
}

const resolveFilePath = (): string =>
	path.join(app.getPath("userData"), REFRESH_TOKEN_FILE)

const broadcastAuthSessionInvalid = (): void => {
	for (const win of BrowserWindow.getAllWindows()) {
		if (!win.isDestroyed()) {
			win.webContents.send("auth:session-invalid")
		}
	}
}

class TokenStore {
	private accessToken: AccessTokenStorage | null = null
	private refreshToken: string | null = null
	// -- refresh 并发去重
	private refreshPromise: Promise<string | null> | null = null
	private retryTimer: ReturnType<typeof setTimeout> | null = null
	private retryDelay = REFRESH_RETRY_MIN_MS
	private sessionVersion = 0
	private diskOperation = Promise.resolve()

	private resetRetry(): void {
		if (this.retryTimer) clearTimeout(this.retryTimer)
		this.retryTimer = null
		this.retryDelay = REFRESH_RETRY_MIN_MS
	}

	private startSession(): void {
		this.sessionVersion++
		this.refreshPromise = null
		this.resetRetry()
	}

	private updateDisk(operation: () => Promise<void>): Promise<void> {
		this.diskOperation = this.diskOperation.then(operation, operation)
		return this.diskOperation
	}

	private scheduleRetry(reason: string): void {
		if (!this.refreshToken || this.retryTimer) return
		const delay = this.retryDelay
		this.retryDelay = Math.min(delay * 2, REFRESH_RETRY_MAX_MS)
		logger.warn(
			`[tokenStore] ${reason}，保留登录凭证，${delay / 1000} 秒后重试`,
		)
		this.retryTimer = setTimeout(() => {
			this.retryTimer = null
			void this.refreshAccessToken()
		}, delay)
		this.retryTimer.unref()
	}

	// -- 启动时从磁盘解密 refresh_token 到内存
	async init(): Promise<void> {
		try {
			if (!safeStorage.isEncryptionAvailable()) return
			const filePath = resolveFilePath()
			const buf = await fs.readFile(filePath).catch(() => null)
			if (!buf) return
			const decrypted = safeStorage.decryptString(buf)
			if (decrypted) this.refreshToken = decrypted
		} catch (error) {
			logger.error(
				`[tokenStore] init 解密 refresh_token 失败: ${error instanceof Error ? error.message : String(error)}`,
			)
		}
	}

	// -- 登录成功后同步两个 token；refresh 加密写盘，access 存内存
	async setTokens(tokens: {
		access_token: string
		refresh_token: string
	}): Promise<void> {
		this.startSession()
		this.accessToken = {
			access_token: tokens.access_token,
			exp: decodeJwtExp(tokens.access_token),
		}
		this.refreshToken = tokens.refresh_token
		await this.persistRefreshToken(tokens.refresh_token)
	}

	// -- 清除内存与磁盘
	async clear(): Promise<void> {
		this.startSession()
		this.accessToken = null
		this.refreshToken = null
		await this.updateDisk(async () => {
			try {
				await fs.rm(resolveFilePath(), { force: true })
			} catch (error) {
				logger.warn(
					`[tokenStore] 清理刷新凭证失败: ${formatErrorWithCause(error)}`,
				)
			}
		})
	}

	// -- 内存中是否同时存在 access_token 与 refresh_token
	hasBothTokensInMemory(): boolean {
		const access = this.accessToken?.access_token
		return Boolean(access && this.refreshToken)
	}

	/**
	 * 获取 access_token
	 * - force：强制 await refresh
	 * - 缺失或已过期：await refresh
	 * - 临近过期（<20min）且未过期：立即返回当前 token，并触发异步 refresh
	 * - 其它：直接返回当前 token
	 */
	async getAccessToken(
		options: { force?: boolean } = {},
	): Promise<string | null> {
		const current = this.accessToken
		const nowMs = Date.now()
		const nowSec = Math.floor(nowMs / 1000)
		const expSec = current?.exp ?? null
		const remainMs = expSec !== null ? expSec * 1000 - nowMs : null
		const baseDebug = `[tokenStore][debug] getAccessToken force=${Boolean(options.force)} hasAccess=${Boolean(current?.access_token)} hasRefresh=${Boolean(this.refreshToken)} exp=${expSec ?? "null"} now=${nowSec} remainMs=${remainMs ?? "null"}`

		if (options.force) {
			logger.info(`${baseDebug} branch=force_refresh`)
			return this.refreshAccessToken()
		}

		if (!current || (expSec !== null && expSec <= nowSec)) {
			logger.info(
				`${baseDebug} branch=await_refresh reason=${!current ? "missing_access" : "expired"}`,
			)
			return this.refreshAccessToken()
		}

		if (expSec !== null && remainMs !== null && remainMs < NEAR_EXPIRE_MS) {
			logger.info(`${baseDebug} branch=async_refresh_near_expire`)
			void this.refreshAccessToken()
			return current.access_token
		}

		logger.info(`${baseDebug} branch=return_current`)
		return current.access_token
	}

	private async refreshAccessToken(): Promise<string | null> {
		if (this.refreshPromise) return this.refreshPromise
		const refreshToken = this.refreshToken
		if (!refreshToken || this.retryTimer) return null
		const version = this.sessionVersion

		const promise = (async () => {
			try {
				const res = await fetch(`${BASE_URL}/user/auth/refresh`, {
					method: "POST",
					headers: {
						Authorization: `Bearer ${refreshToken}`,
						"Content-Type": "application/json",
					},
					redirect: "error",
					signal: AbortSignal.timeout(REFRESH_TIMEOUT_MS),
				})
				if (version !== this.sessionVersion) return null

				// 只有刷新接口明确拒绝凭证时，才结束会话。
				if (res.status === 401) {
					logger.warn("[tokenStore] 刷新接口拒绝凭证，结束会话")
					const cleared = this.clear()
					const clearedVersion = this.sessionVersion
					await cleared
					if (clearedVersion === this.sessionVersion) {
						broadcastAuthSessionInvalid()
					}
					return null
				}

				if (!res.ok) {
					this.scheduleRetry(`刷新 access_token 失败，HTTP ${res.status}`)
					return null
				}

				const data = (await res.json()) as AuthRefreshResponse
				if (version !== this.sessionVersion) return null
				const exp =
					typeof data?.access_token === "string"
						? decodeJwtExp(data.access_token)
						: null
				if (!data?.success || exp === null || exp * 1000 <= Date.now()) {
					this.scheduleRetry("刷新 access_token 响应无效")
					return null
				}

				this.resetRetry()
				this.accessToken = { access_token: data.access_token, exp }
				logger.info("[tokenStore] 刷新 access_token 成功")

				if (
					typeof data.refresh_token === "string" &&
					data.refresh_token &&
					data.refresh_token !== refreshToken
				) {
					this.refreshToken = data.refresh_token
					await this.persistRefreshToken(data.refresh_token)
				}
				return version === this.sessionVersion ? data.access_token : null
			} catch (error) {
				if (version === this.sessionVersion) {
					this.scheduleRetry(
						`刷新 access_token 异常: ${formatErrorWithCause(error)}`,
					)
				}
				return null
			}
		})()

		this.refreshPromise = promise
		try {
			return await promise
		} finally {
			if (this.refreshPromise === promise) this.refreshPromise = null
		}
	}

	// -- 先结束本地会话并取消重试，再通知后端
	async logout(): Promise<void> {
		const refreshToken = this.refreshToken
		await this.clear()
		if (refreshToken) {
			try {
				await fetch(`${BASE_URL}/user/auth/logout`, {
					method: "POST",
					redirect: "error",
					signal: AbortSignal.timeout(REFRESH_TIMEOUT_MS),
					headers: {
						Authorization: `Bearer ${refreshToken}`,
						"Content-Type": "application/json",
					},
				})
			} catch (error) {
				logger.error(
					`[tokenStore] 退出登录失败: ${formatErrorWithCause(error)}`,
				)
			}
		}
	}

	private async persistRefreshToken(token: string): Promise<void> {
		await this.updateDisk(async () => {
			try {
				if (!safeStorage.isEncryptionAvailable()) {
					logger.warn("[tokenStore] safeStorage 不可用，跳过写盘")
					return
				}
				const encrypted = safeStorage.encryptString(token)
				await fs.writeFile(resolveFilePath(), encrypted)
			} catch (error) {
				logger.error(
					`[tokenStore] 写入 refresh_token 失败: ${error instanceof Error ? error.message : String(error)}`,
				)
			}
		})
	}
}

export const tokenStore = new TokenStore()
