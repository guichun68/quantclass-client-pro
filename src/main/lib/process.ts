/**
 * quantclass-client
 * Copyright (c) 2025 量化小讲堂
 *
 * Licensed under the Business Source License 1.1 (BUSL-1.1).
 * Additional Use Grant: None
 * Change Date: 2028-08-22 | Change License: GPL-3.0-or-later
 * See the LICENSE file and https://mariadb.com/bsl11/
 */

import {
	type ChildProcessWithoutNullStreams,
	type SpawnOptionsWithoutStdio,
	exec,
	execFileSync,
	spawn,
} from "node:child_process"
import fs from "node:fs"
import { updateKernal } from "@/main/core/runpy.js"
import { tokenStore } from "@/main/lib/tokenStore.js"
import { userStore } from "@/main/lib/userStore.js"
import store, { CONFIG_PATH, ROCKET_STR_INFO_PATH } from "@/main/store/index.js"
import { isKernalRunning } from "@/main/utils/tools.js"
import logger from "@/main/utils/wiston.js"
import { platform } from "@electron-toolkit/utils"
import dayjs from "dayjs"
import { getKernalPath } from "../utils/common.js"
import windowManager from "./WindowManager.js"

export class ProcessManage {
	private processes: Map<
		number,
		{
			action: string
			createdAt: string
			child: ChildProcessWithoutNullStreams
			pid?: number
			kernel: "fuel" | "rocket" | "fusion" | "scm"
		}
	>

	constructor() {
		this.processes = new Map()
	}

	spawnProcess(
		command: string,
		args: string[],
		options: SpawnOptionsWithoutStdio,
		action: string,
		kernel: "fuel" | "rocket" | "fusion" | "scm" = "fuel",
	) {
		const childProcess = spawn(command, args, options)

		childProcess.on("error", (err) => {
			logger.error(`[${kernel}] spawn 失败: ${err.message}`)
		})

		const createdAt = dayjs().format("YYYY-MM-DD HH:mm")
		if (!childProcess.pid) {
			logger.error(`[${kernel}] 创建进程失败: pid失败`)
			return undefined
		}
		this.processes.set(childProcess.pid, {
			child: childProcess,
			action,
			createdAt,
			pid: childProcess.pid,
			kernel,
		})

		// 监听进程结束事件，自动从存储中删除
		childProcess.on("exit", async (code, signal) => {
			logger.info(
				`[${kernel}] Process ${childProcess.pid} ${action} exited with code ${code} and signal ${signal}`,
			)
			this.processes.delete(childProcess.pid!)
		})
		// console.log("44444")

		return childProcess
	}

	hasProcess(pid: number): boolean {
		return this.processes.has(pid)
	}

	// 5.1 与本地版共享内核文件，仅停止本实例创建的进程树。
	killProcess(pid: number): boolean {
		const child = this.processes.get(pid)?.child
		if (!child || child.exitCode !== null || child.signalCode !== null)
			return false
		try {
			if (platform.isWindows) {
				execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], {
					windowsHide: true,
					stdio: "ignore",
				})
				return true
			}
			return child.kill()
		} catch {
			logger.warn("未能停止本地内核进程 " + pid)
			return false
		}
	}

	stopOwned(kernel?: string) {
		for (const [pid, entry] of this.processes) {
			if (!kernel || entry.kernel === kernel) this.killProcess(pid)
		}
	}

	getRunningProcesses() {
		return Array.from(this.processes.entries()).map(
			([pid, { action, createdAt, kernel }]) => ({
				pid,
				action,
				kernel: kernel,
				createdAt,
			}),
		)
	}

	hasProcessWithAction(action: string): boolean {
		return Array.from(this.processes.values()).some(
			(process) => process.action === action,
		)
	}
}

export const process_manager = new ProcessManage()

export const execBin = async (
	args: string[],
	action: string,
	kernel: "fuel" | "rocket" | "fusion" | "scm" = "fuel",
	extraEnv?: string | Record<string, string>,
	canStart?: () => boolean,
) => {
	try {
		const api_key = await store.getSetting("api_key", "")
		const hid = await store.getSetting("hid", "")
		const userAccount = await userStore.getUserAccount()

		if (kernel !== "fuel") {
			const isAnonymous = (!api_key && !hid) || !userAccount?.isLoggedIn //--是否是游客
			const isAllowed = userAccount?.isMember // --是否是分享会
			if (isAnonymous) {
				logger.warn(`[exec-${kernel}] 未登录，不调用内核`)
				return
			}
			if (!isAllowed) {
				logger.warn(`[exec-${kernel}] 非分享会，不调用内核`)
				return
			}
		}

		// -- 根据指定的内核选择相应的执行文件路径
		if (kernel === "rocket")
			throw new Error("本地版未接入券商委托，不能启动 Rocket")
		const binPath = await getKernalPath(kernel)
		const isKernalExist = fs.existsSync(binPath)

		if (!isKernalExist) {
			logger.warn(`[exec-${kernel}] 内核不存在，下载中`)
			try {
				await updateKernal(kernel)
			} catch (e) {
				logger.error(
					`[exec-${kernel}] 内核更新失败: ${JSON.stringify(e, null, 2)}`,
				)
			}
		}

		const fuelRunning = await isKernalRunning("fuel")
		const fusionRunning = await isKernalRunning("fusion")
		if (platform.isMacOS) exec(`chmod +x ${binPath}`)

		logger.info(`[exec-${kernel}] 内核路径: ${binPath}`)
		logger.info(
			`[exec-${kernel}] fuel(${fuelRunning})、fusion(${fusionRunning})`,
		)

		// 仅阻止重复启动「自动更新所有数据」，允许历史数据与实时数据更新（min_data）同时执行
		if (
			fuelRunning &&
			kernel === "fuel" &&
			action === "自动更新所有数据" &&
			process_manager.hasProcessWithAction("自动更新所有数据")
		) {
			logger.warn(`[exec-${kernel}] 自动更新所有数据仍在运行中，退出 execBin`)
			return
		}
		if (fusionRunning && kernel === "fusion") {
			logger.warn(`[exec-${kernel}] 仍在运行中，退出 execBin`)
			return
		}
		if (
			kernel === "fusion" &&
			action === "选股" &&
			process_manager.hasProcessWithAction("选股")
		) {
			logger.warn(`[exec-${kernel}] 已存在选股的进程，跳过执行`)
			return
		}

		logger.info(`[exec-${kernel}] ${action} 开始执行...`)

		const fuelCodePath = await store.getAllDataPath(["code"])
		const fuelProTradingPath = await store.getAllDataPath(["real_trading"])
		const accessToken = await tokenStore.getAccessToken()
		logger.info(`export PYTHONPATH=${fuelCodePath}`)
		logger.info(`export FUEL_CODE_PATH=${fuelCodePath}`)
		logger.info(`export FUEL_CLIENT_CONFIG_PATH=${CONFIG_PATH}`)
		logger.info(`export FUEL_PRO_TRADING_PATH=${fuelProTradingPath}`)
		logger.info(`export ROCKET_STR_INFO_PATH=${ROCKET_STR_INFO_PATH}`)
		logger.info(`~% ${kernel} ${args.join(" ")}`)

		const useOpenSell = await store.getValue(
			"real_market_config.use_open_sell",
			"0",
		)

		return new Promise((resolve, reject) => {
			// -- 内核目录
			process.env.FUEL_CODE_PATH = fuelCodePath
			// -- 客户端配置路径
			process.env.FUEL_CLIENT_CONFIG_PATH = CONFIG_PATH
			// -- 实盘 real_trading 路径
			process.env.FUEL_PRO_TRADING_PATH = fuelProTradingPath
			// -- 内核目录
			process.env.PYTHONPATH = fuelCodePath
			// -- 实盘 rocket 路径
			process.env.ROCKET_STR_INFO_PATH = ROCKET_STR_INFO_PATH
			process.env.PYTHON8 = "1"
			process.env.PYTHONUNBUFFERED = "1"
			process.env.PYTHONIOENCODING = "utf8"
			process.env.USE_OPEN_SELL = useOpenSell as string
			if (typeof extraEnv === "string") {
				process.env.FUEL_TEMP_FILE_PATH = extraEnv
			} else {
				process.env.FUEL_TEMP_FILE_PATH = ""
				if (extraEnv) Object.assign(process.env, extraEnv)
			}

			const env: NodeJS.ProcessEnv = {
				...process.env,
				FUEL_ACCESS_TOKEN: accessToken ?? "",
			}

			if (canStart && !canStart()) return resolve(undefined)
			const pythonProcess = process_manager.spawnProcess(
				binPath,
				args,
				{
					env,
				},
				action,
				kernel,
			)
			if (pythonProcess) {
				handlePythonProcess(pythonProcess, resolve, reject, kernel, action)
				if (kernel === "scm") {
					resolve?.(undefined)
				}
			} else {
				logger.error(`[exec-${kernel}] 创建进程失败`)
				reject?.(new Error(`[exec-${kernel}] 创建进程失败`))
			}
		})
	} catch (error) {
		logger.error(`[exec-${kernel}] 内核 ${action} 执行时发生错误: ${error}`)
		return
	}
}

function handlePythonProcess<T = any>(
	pythonProcess: ChildProcessWithoutNullStreams,
	resolve: (value?: T) => void,
	reject: (reason?: any) => void,
	kernel: "fuel" | "rocket" | "fusion" | "scm",
	action: string,
) {
	const mainWindow = windowManager.getWindow()
	const terminalWindow = windowManager.getWindowById("terminal")
	const logType = kernel === "fuel" ? "fuel" : "realMarket"

	pythonProcess.stdout.on("data", (data: any) => {
		const utf8Data = `${data.toString("utf8")}`

		if (mainWindow?.webContents) {
			mainWindow.webContents.send("send-python-output", utf8Data, logType)
			if (terminalWindow) {
				terminalWindow?.webContents.send(
					"send-python-output",
					utf8Data,
					logType,
				)
			}
		} else {
			logger.error("主窗口或主窗口的 webContents 未定义")
		}
	})

	pythonProcess.stderr.on("data", (data: any) => {
		const utf8Data = `${data.toString("utf8")}`

		const isProgressBar = utf8Data.includes("\r") || /\d+%\|/.test(utf8Data)
		if (isProgressBar) return

		logger.error(`[${kernel}] ${action} 标准错误: ${utf8Data}`)

		reject?.(new Error(`${kernel} ${action} 错误: ${utf8Data}`))
	})

	pythonProcess.on("close", async (code: any) => {
		logger.info(`[${kernel}] ${action} 以代码 ${code} 退出`)

		if (code === 0) {
			resolve?.()
		} else {
			reject?.(new Error(`[${kernel}] ${action} 进程以代码 ${code} 退出`))
		}
	})
}
