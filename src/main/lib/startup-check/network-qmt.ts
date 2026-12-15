/**
 * quantclass-client
 * Copyright (c) 2025 量化小讲堂
 *
 * Licensed under the Business Source License 1.1 (BUSL-1.1).
 * Additional Use Grant: None
 * Change Date: 2028-08-22 | Change License: GPL-3.0-or-later
 * See the LICENSE file and https://mariadb.com/bsl11/
 */

import { checkPlanAConfig } from "../plan-a.js"
import logger from "@/main/utils/wiston.js"

export interface StartupCheckResult {
	ok: boolean
	message: string
	durationMs: number
	detail?: string
}

const NETWORK_PROBE_URL = "https://www.baidu.com"
const NETWORK_TIMEOUT_MS = 5000

// -- 使用 fetch + AbortController 实现带超时的 HTTPS 请求
async function fetchWithTimeout(
	url: string,
	timeoutMs: number,
): Promise<{ ok: boolean; status?: number; error?: string }> {
	const controller = new AbortController()
	const timer = setTimeout(() => controller.abort(), timeoutMs)

	try {
		const res = await fetch(url, {
			method: "HEAD",
			signal: controller.signal,
			redirect: "follow",
		})
		return { ok: res.ok || res.status > 0, status: res.status }
	} catch (e) {
		const err = e as Error
		const isAbort = err.name === "AbortError"
		return {
			ok: false,
			error: isAbort ? `请求超时（>${timeoutMs}ms）` : err.message,
		}
	} finally {
		clearTimeout(timer)
	}
}

// -- 网络连通性探测
export async function checkNetworkConnectivity(): Promise<StartupCheckResult> {
	const start = Date.now()

	const httpRes = await fetchWithTimeout(NETWORK_PROBE_URL, NETWORK_TIMEOUT_MS)
	const durationMs = Date.now() - start

	if (httpRes.ok) {
		const detail = `HTTPS ${NETWORK_PROBE_URL} 状态码 ${httpRes.status ?? "?"}`
		logger.info(`[startup-check] 网络检测通过：${detail}，耗时 ${durationMs}ms`)
		return {
			ok: true,
			message: "网络连接正常",
			detail,
			durationMs,
		}
	}

	const detail =
		httpRes.error ?? `HTTPS 请求失败（状态 ${httpRes.status ?? "?"}）`
	logger.error(`[startup-check] 网络检测失败：${detail}`)
	return {
		ok: false,
		message: "网络连接异常，请检查网络后重试",
		detail,
		durationMs,
	}
}

export async function checkQmtConfig(): Promise<StartupCheckResult> {
	const start = Date.now()
	try {
		const linux = process.platform === "linux"
		checkPlanAConfig(false, !linux)
		return {
			ok: true,
			message: "本地配置完整",
			detail: linux
				? "已检查账户配置、数据目录设置和 Wine。启动时将检查并补齐内核，不连接券商。"
				: "已检查账户配置、QMT 目录及数据和选股内核。未连接券商。",
			durationMs: Date.now() - start,
		}
	} catch (err) {
		return {
			ok: false,
			message: "本地配置不完整",
			detail: err instanceof Error ? err.message : "读取配置失败",
			durationMs: Date.now() - start,
		}
	}
}
