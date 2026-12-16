/**
 * quantclass-client
 * Copyright (c) 2025 量化小讲堂
 *
 * Licensed under the Business Source License 1.1 (BUSL-1.1).
 * Additional Use Grant: None
 * Change Date: 2028-08-22 | Change License: GPL-3.0-or-later
 * See the LICENSE file and https://mariadb.com/bsl11/
 */

import { checkPlanAConfig, supportsSelection } from "./plan-a.js"
import windowManager from "@/main/lib/WindowManager.js"
import { ensureKernel, execBin } from "@/main/lib/process.js"
import { userStore } from "@/main/lib/userStore.js"
import { loadTradingDaysFromPeriodOffsetCsv } from "@/main/utils/common.js"
import {
	isAnyKernalBusy,
	isKernalBusy,
	isTradingTime,
} from "@/main/utils/tools.js"
import logger from "@/main/utils/wiston.js"
import { LIBRARY_TYPE } from "@/shared/constants.js"
import {
	getLocalCalendarYmd,
	isLocalYmdTradingDayInCalendar,
} from "@/shared/lib/trading-day.js"
import type { UserAccount } from "@/shared/types/user.js"
import { platform } from "@electron-toolkit/utils"
import dayjs from "dayjs"
import isBetween from "dayjs/plugin/isBetween.js"
import Store from "electron-store"
import schedule from "node-schedule"

const _store = new Store()
_store.set("auto_real_trading", false)

dayjs.extend(isBetween)

// -- 将状态相关的常量和类型定义集中管理
interface SystemState {
	isSetAutoUpdate: boolean
	isSetAutoTrading: boolean
	isSetAutoMinData: boolean
	job: schedule.Job | null
	minDataJob: schedule.Job | null
	minDataMode: "fast" | "stable"
	isOnline: boolean
}

// -- 系统状态
const systemState: SystemState = {
	isSetAutoUpdate: false,
	isSetAutoTrading: false,
	isSetAutoMinData: false,
	job: null,
	minDataJob: null,
	minDataMode: "fast",
	isOnline: true,
}

/**
 * 初始化系统状态
 */
async function initializeSystem() {
	try {
		// -- 非 Windows 平台到此结束
		if (!platform.isWindows) return

		// 强制更新用户信息
		const userInfo = await userStore.getUserAccount(true)

		// 若未获取到或不是共享会会员则return
		if (!userInfo?.isMember) return
	} catch (error) {
		logger.error(`系统初始化失败: ${error}`)
		throw error // -- 向上抛出错误，让调用方处理
	}
}

/**
 * 取消定时任务
 */
const cancelScheduler = () => {
	logger.info("[scheduler] 取消定时任务")
	if (systemState.job !== null) {
		systemState.job.cancel()
		systemState.job = null
	}
}

/**
 * 获取当前15分钟时间，格式为 "HH:mm"，如 "00:00"、"00:15"
 */
function getCurrent15m(): string {
	const now = dayjs()
	const hour = now.hour().toString().padStart(2, "0")
	const minute = Math.floor(now.minute() / 15) * 15
	const minuteStr = minute.toString().padStart(2, "0")
	return `${hour}:${minuteStr}`
}

// 初始化可能等待网络，其间收到停止或新的启动请求时，丢弃旧请求。
let historyRequest = 0
const setupScheduler = async (requestId: number) => {
	// -- 重置已存在的调度任务
	cancelScheduler()

	const mw = windowManager.getWindow()
	try {
		mw?.webContents.send("send-schedule-status", "init")
		await initializeSystem()
		if (requestId !== historyRequest) return
	} catch (error) {
		mw?.webContents.send("send-schedule-status", "error")
		throw error
	}

	/**
	 * 定时任务：每分钟执行一次
	 * - 检查网络状态
	 * - 检查用户登录状态
	 * - 检查 Plan A 策略调度状态
	 * - 唤醒 Fuel
	 * - 唤醒 Fusion
	 */
	systemState.job = schedule.scheduleJob("* * * * *", async () => {
		const request = tradingRequest
		logger.info(">>>>>>>>>>>>>>>> scheduler start <<<<<<<<<<<<<<<<")
		const userAccount = await userStore.getUserAccount() // -- 获取用户状态
		const allowConcurrentFuelTasks = isTradingTime()

		mw?.webContents.send("send-schedule-status", "start")
		logger.info(
			`[scheduler] 自动数据: ${systemState.isSetAutoUpdate}, 策略调度: ${systemState.isSetAutoTrading}, 在线: ${systemState.isOnline}, 用户登录: ${userAccount?.isLoggedIn}`,
		)

		// -- 检查网络状态
		if (!systemState.isOnline) {
			logger.info("[network] 网络离线，跳过本轮调度")
			mw?.webContents.send("send-schedule-status", "outline")
			return
		}

		// -- 检查用户登录：未登录直接返回
		if (!userAccount?.isLoggedIn) {
			if (systemState.isSetAutoTrading)
				pauseSelection("登录已失效，已暂停策略调度")
			logger.info("[user] 用户未登录，跳过本轮调度")
			return
		}

		const requireTrading = systemState.isSetAutoTrading && supportsSelection
		if (requireTrading && !userAccount.isMember)
			pauseSelection("会员状态变化，已暂停策略调度")

		if (
			await isAnyKernalBusy(
				allowConcurrentFuelTasks ? ["fusion"] : ["fusion", "fuel"],
			)
		) {
			logger.info("[scheduler] 内核正忙，跳过本轮调度")
			return
		}

		// -- 当设置自动更新数据的时候，自动唤醒Fuel

		if (systemState.isSetAutoUpdate) {
			// -- 获取定时任务时间
			const dataModuleTimes = (await _store.get(
				"schedule.dataModule",
				[],
			)) as string[]
			const dataModuleAuto = dataModuleTimes.length === 0
			const current15m = getCurrent15m()
			const isScheduleDataModule =
				dataModuleAuto || dataModuleTimes.includes(current15m)
			logger.info(
				`[scheduler-fuel] 数据模块定时任务: ${dataModuleTimes}, 当前时间: ${current15m}, 是否更新: ${isScheduleDataModule}`,
			)
			const isFuelBusy = await isKernalBusy("fuel")
			if (isFuelBusy && !allowConcurrentFuelTasks) {
				logger.info("[fuel] 内核正忙，跳过本轮调度")
			} else if (!isScheduleDataModule) {
				logger.info("[fuel] 非定时更新数据时间，跳过本轮数据更新")
			} else {
				if (requestId === historyRequest) await wakeUpFuel(mw, requestId)
			}
		}

		// 数据更新可能耗时数分钟。暂停或重启后，旧轮次不可再触发选股。
		if (requireTrading && selectionCurrent(request)) {
			// -- 获取定时任务时间
			const selectModuleTimes = (await _store.get(
				"schedule.selectModule",
				[],
			)) as string[]
			const selectModuleAuto = selectModuleTimes.length === 0
			const current15m = getCurrent15m()
			const isScheduleSelectModule =
				selectModuleAuto || selectModuleTimes.includes(current15m)
			logger.info(
				`[scheduler-select] 选股模块定时任务: ${selectModuleTimes}, 当前时间: ${current15m}, 是否更新: ${isScheduleSelectModule}`,
			)

			logger.info(`[libraryType] 策略类型${_store.get(LIBRARY_TYPE, "pos")}`)
			if (await isKernalBusy("fusion")) {
				logger.info("[fusion] 内核正忙，跳过本轮调度")
			} else if (!isScheduleSelectModule) {
				logger.info("[fusion] 非定时选股时间，跳过本轮选股")
			} else {
				await wakeUpFusion(userAccount, mw, request)
			}
		} else {
			logger.info("[scheduler] 策略调度未开启或已暂停，跳过选股")
		}
		mw?.webContents.send("send-schedule-status", "done")
		logger.info(">>>>>>>>>>>>>>>> scheduler done <<<<<<<<<<<<<<<<")
	})

	if (!systemState.job) throw new Error("创建数据定时任务失败")
}

// -- 处理自动更新逻辑
async function wakeUpFuel(mw, requestId: number) {
	try {
		logger.info("[fuel] 自动更新所有数据...")
		mw?.webContents.send("send-schedule-status", "fuel_start")
		await execBin(
			["all_data"],
			"自动更新所有数据",
			"fuel",
			undefined,
			() => requestId === historyRequest && systemState.isSetAutoUpdate,
		)
	} catch (error) {
		logger.info(`[scheduler] runtime error(${error})`)
	} finally {
	}
}

async function wakeUpFusion(userAccount: UserAccount, mw, request: number) {
	if (!userAccount?.isMember || !supportsSelection) {
		logger.info("[fusion] 当前账户或平台不支持选股")
		return
	}
	try {
		mw?.webContents.send("send-schedule-status", "fusion_start")
		await execBin(["select", "trading"], "选股", "fusion", undefined, () =>
			selectionCurrent(request),
		)
	} catch (error) {
		logger.error(`[fusion] runtime error(${error})`)
		if (request === tradingRequest && process.platform === "linux")
			pauseSelection("Fusion 执行失败，已暂停策略调度，请查看选股日志")
	} finally {
	}
}

/**
 * 切换定时任务状态，前端启动或者停止定时任务的函数
 * @param {Boolean} isOn - 是否启用定时任务
 */
const setAutoUpdate = async (isOn: boolean): Promise<boolean> => {
	if (isOn && systemState.isSetAutoUpdate && systemState.job) {
		publishSchedule()
		return true
	}
	const request = ++historyRequest
	try {
		if (!isOn) {
			systemState.isSetAutoUpdate = false
			cancelScheduler()
			pauseSelection("历史数据更新已暂停")
		} else {
			await setupScheduler(request)
			if (request !== historyRequest) return false
			systemState.isSetAutoUpdate = true
		}
		logger.info(`[fuel] 自动更新数据: ${systemState.isSetAutoUpdate}`)
		return true
	} catch (error) {
		if (request !== historyRequest) return false
		systemState.isSetAutoUpdate = false
		pauseSelection("历史数据更新失败，已暂停策略调度")
		logger.error(`[fuel] 设置自动更新失败: ${error}`)
		return false
	} finally {
		publishSchedule()
	}
}

let tradingRequest = 0
let activeConfig = ""

export function scheduleSnapshot() {
	return {
		selection: systemState.isSetAutoTrading,
		history: systemState.isSetAutoUpdate,
		minutes: systemState.isSetAutoMinData,
	}
}

// HTTP、界面和调度器内部停机共用同一个状态通知。
function publishSchedule() {
	const win = windowManager.getWindow()
	if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) {
		win.webContents.send("schedule-changed", scheduleSnapshot())
	}
}

function pauseSelection(reason: string) {
	tradingRequest++
	activeConfig = ""
	if (!systemState.isSetAutoTrading) return
	systemState.isSetAutoTrading = false
	logger.info("[scheduler] " + reason)
	publishSchedule()
	const win = windowManager.getWindow()
	if (win && !win.isDestroyed())
		win.webContents.send("selection-paused", reason)
}

function selectionCurrent(request: number) {
	if (request !== tradingRequest || !systemState.isSetAutoTrading) return false
	try {
		if (activeConfig === checkPlanAConfig(true)) return true
	} catch (error) {
		logger.warn("[scheduler] " + String(error))
	}
	pauseSelection("账户、策略或目录变化，请检查配置后重新启动")
	return false
}

// 仅调度 Fusion。真实委托、Rocket 心跳和策略调度不共享开启状态。
const setAutoTrading = async (
	isOn: boolean,
	mode: "fast" | "stable" = "fast",
): Promise<boolean> => {
	if (!isOn) {
		pauseSelection("已暂停策略调度")
		return true
	}
	if (!supportsSelection)
		throw new Error("策略调度支持 Windows 和 Linux x86_64")
	if (systemState.isSetAutoTrading) return true
	const request = ++tradingRequest
	const user = await userStore.getUserAccount()
	if (request !== tradingRequest) return false
	if (!user?.isLoggedIn) throw new Error("请先登录客户端")
	if (!user.isMember) throw new Error("策略调度仅限分享会会员使用")
	const linux = process.platform === "linux"
	const config = checkPlanAConfig(true, !linux)
	if (linux) {
		for (const kernel of ["fuel", "fusion"] as const) {
			await ensureKernel(kernel)
			if (request !== tradingRequest) return false
		}
		if (config !== checkPlanAConfig(true))
			throw new Error("下载期间配置已变化，请重新启动")
	}
	if (!systemState.isSetAutoUpdate || !systemState.job) {
		if (!(await setAutoUpdate(true))) return false
	}
	if (request !== tradingRequest) return false
	if (!systemState.job || !systemState.isSetAutoUpdate)
		throw new Error("历史数据调度创建失败，请检查数据更新日志")
	if (config !== checkPlanAConfig(true))
		throw new Error("配置已变化，请重新启动")
	// Linux 没有本地券商终端，不能把启动选股视为分钟行情已接通。
	if (!linux) {
		if (!systemState.isSetAutoMinData || !systemState.minDataJob)
			setAutoMinData({ isOn: true, mode })
		if (!systemState.minDataJob) throw new Error("实时数据调度创建失败")
	}
	activeConfig = config
	systemState.isSetAutoTrading = true
	publishSchedule()
	logger.info("[scheduler] Plan A 策略调度已开启，券商委托未接入")
	return true
}

// ============================================================================
// 实时数据（min data）定时任务
// ============================================================================

function isMinDataIntradayWindow(now = dayjs()): boolean {
	const timeInMinutes = now.hour() * 60 + now.minute()
	const isMorning =
		timeInMinutes >= 9 * 60 + 16 && timeInMinutes <= 11 * 60 + 26
	const isAfternoon =
		timeInMinutes >= 13 * 60 + 1 && timeInMinutes <= 15 * 60 + 1
	return isMorning || isAfternoon
}

async function shouldRunMinDataSchedule(): Promise<
	{ run: true } | { run: false; message: string }
> {
	if (!isMinDataIntradayWindow()) {
		return { run: false, message: "[min-data] 非交易时段，跳过本轮" }
	}

	const calendar = await loadTradingDaysFromPeriodOffsetCsv()
	if (calendar.length === 0) {
		return {
			run: false,
			message: "[min-data] 未读到 period_offset.csv 交易日历，跳过本轮",
		}
	}

	const ymd = getLocalCalendarYmd(new Date())
	if (!isLocalYmdTradingDayInCalendar(calendar, ymd)) {
		return {
			run: false,
			message: `[min-data] 今日 ${ymd} 非交易日，跳过本轮`,
		}
	}

	return { run: true }
}

const cancelMinDataScheduler = () => {
	if (systemState.minDataJob !== null) {
		systemState.minDataJob.cancel()
		systemState.minDataJob = null
	}
}

async function wakeUpMinData() {
	const mw = windowManager.getWindow()

	const scheduleCheck = await shouldRunMinDataSchedule()
	if (!scheduleCheck.run) {
		logger.info(scheduleCheck.message)
		return
	}

	const userAccount = await userStore.getUserAccount()
	const allowConcurrentFuelTasks = isTradingTime()

	if (!systemState.isOnline) {
		logger.info("[min-data] 网络离线，跳过本轮")
		mw?.webContents.send("min-data-schedule-status", {
			type: "skipped",
			reason: "offline",
		})
		return
	}

	if (!userAccount?.isLoggedIn) {
		if (systemState.isSetAutoTrading)
			pauseSelection("登录已失效，已暂停策略调度")
		logger.info("[min-data] 用户未登录，跳过本轮")
		mw?.webContents.send("min-data-schedule-status", {
			type: "skipped",
			reason: "unauthorized",
		})
		return
	}

	const isFuelBusy = await isKernalBusy("fuel")
	if (isFuelBusy && !allowConcurrentFuelTasks) {
		logger.info("[min-data] Fuel 内核正忙，跳过本轮")
		mw?.webContents.send("min-data-schedule-status", {
			type: "skipped",
			reason: "busy",
		})
		return
	}

	mw?.webContents.send("min-data-schedule-status", {
		type: "executing",
		task: "accurate",
	})
	try {
		const args =
			systemState.minDataMode === "stable"
				? ["min_data", "thread"]
				: ["min_data"]
		const action = `定时获取准确QMT数据-${systemState.minDataMode === "stable" ? "稳定" : "极速"}模式`
		await execBin(args, action)
		logger.info("[min-data] 准确数据获取完成")
	} catch (error) {
		logger.error(`[min-data] 准确数据获取失败: ${error}`)
	}

	mw?.webContents.send("min-data-schedule-status", { type: "done" })
}

const setupMinDataScheduler = () => {
	cancelMinDataScheduler()
	// 每日触发，具体是否执行由 period_offset.csv 交易日历判断
	systemState.minDataJob = schedule.scheduleJob("1/5 * * * *", wakeUpMinData)
	logger.info(`[min-data] 定时任务已启动，模式: ${systemState.minDataMode}`)
}

const setAutoMinData = (options: {
	isOn: boolean
	mode?: "fast" | "stable"
}) => {
	systemState.isSetAutoMinData = options.isOn
	if (options.mode !== undefined) systemState.minDataMode = options.mode

	logger.info(
		`[min-data] 自动更新: ${systemState.isSetAutoMinData}, 模式: ${systemState.minDataMode}`,
	)

	if (!options.isOn) {
		pauseSelection("实时数据更新已暂停")
		cancelMinDataScheduler()
		publishSchedule()
		return
	}

	setupMinDataScheduler()
	publishSchedule()
}

export { setAutoUpdate, setAutoTrading, setAutoMinData, systemState }
