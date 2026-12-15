/**
 * quantclass-client
 * Copyright (c) 2025 量化小讲堂
 *
 * Licensed under the Business Source License 1.1 (BUSL-1.1).
 * Additional Use Grant: None
 * Change Date: 2028-08-22 | Change License: GPL-3.0-or-later
 * See the LICENSE file and https://mariadb.com/bsl11/
 */

import { isLinux } from "@/renderer/constant"
import {
	isAutoRocketAtom,
	isMinDataUpdatingAtom,
	minDataModeAtom,
	isUpdatingAtom,
} from "@/renderer/store"
import {
	fusionAtom,
	libraryTypeAtom,
	selectStgListAtom,
} from "@/renderer/store/storage"
import type {
	PosStrategyType,
	SelectStgType,
	StgGroupType,
} from "@/renderer/types/strategy"
import { useAtom, useAtomValue } from "jotai"
import { useCallback, useMemo } from "react"
import { toast } from "sonner"

export const useToggleAutoRealTrading = () => {
	const [, setHistory] = useAtom(isUpdatingAtom) // -- 获取历史数据是否自动更新
	const [, setMinutes] = useAtom(isMinDataUpdatingAtom)
	const mode = useAtomValue(minDataModeAtom) // -- 获取实时数据是否自动更新
	const [isAutoRocket, setIsAutoRocket] = useAtom(isAutoRocketAtom) // -- 获取是否自动实盘
	const selectStgList = useAtomValue(selectStgListAtom) // -- 获取选择的策略
	const libraryType = useAtomValue(libraryTypeAtom)
	const fusion = useAtomValue(fusionAtom)

	const { setAutoTrading, getStoreValue } = window.electronAPI

	const strategies = useMemo(() => {
		return libraryType === "pos" ? fusion : selectStgList
	}, [libraryType, selectStgList, fusion])

	/**
	 * @description 启动自动实盘
	 */
	const handleToggleAutoRocket = useCallback(
		async (enable: boolean, showToast = true) => {
			if (enable) {
				const tradingMode = await getStoreValue(
					"real_market_config.qmt_mode",
					"",
				)
				if (tradingMode !== "planA") {
					if (showToast) toast.warning("当前内核仅支持券商特邀模式")
					return false
				}
				if (
					!strategies.some(
						(item: SelectStgType | StgGroupType | PosStrategyType) =>
							(item.cap_weight ?? 1) > 0,
					)
				) {
					showToast &&
						toast.warning(
							strategies.length > 0
								? "所有策略权重为 0，请先分配权重"
								: "请先导入策略，再分配权重",
						)
					return
				}

				const realMarketConfig = (await getStoreValue(
					"real_market_config",
				)) as Record<string, any>

				if (
					![
						...(isLinux ? [] : ["qmt_path", "qmt_port"]),
						"account_id",
						"filter_cyb",
						"filter_kcb",
						"filter_bj",
					].every((k) => Object.keys(realMarketConfig).includes(k))
				) {
					showToast && toast.warning("请在实盘配置中完善 QMT 配置")
					return
				}
			}

			try {
				if (!(await setAutoTrading(enable, mode))) {
					if (showToast) toast.error("启动请求已取消，请重新启动调度")
					return false
				}
				setIsAutoRocket(enable)
				if (enable) {
					setHistory(true)
					if (!isLinux) setMinutes(true)
				}
				if (showToast && enable !== isAutoRocket) {
					toast.success(
						enable
							? "策略调度已开启，仅更新数据和选股，不提交委托"
							: "已暂停策略调度，正在计算的任务会继续完成",
					)
				}
			} catch (err) {
				const reason =
					err instanceof Error
						? err.message.replace(
								/^Error invoking remote method 'set-auto-trading': (?:Error: )?/,
								"",
							)
						: "请检查本地配置"
				toast.error("调度未切换", { description: reason })
				return false
			}
			return true
		},
		[mode, strategies, isAutoRocket, setHistory, setMinutes, setIsAutoRocket],
	)

	return {
		isAutoRocket,
		handleToggleAutoRocket,
	}
}
