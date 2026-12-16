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
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "@/renderer/components/ui/dropdown-menu"
import TradeCtrlBtn from "@/renderer/components/trade-ctrl-btn"
import { Badge } from "@/renderer/components/ui/badge"
import { Button } from "@/renderer/components/ui/button"
import { useToggleAutoRealTrading } from "@/renderer/hooks"
import { csvFileNameAtom, realConfigEditModalAtom } from "@/renderer/store"
import { excludedBoards } from "@/shared/lib/selection-boards"
import {
	backtestConfigAtom,
	realMarketConfigSchemaAtom,
} from "@/renderer/store/storage"
import { useQuery } from "@tanstack/react-query"
import { useAtomValue, useSetAtom } from "jotai"
import { ChevronDown, Settings } from "lucide-react"
import { RealResultProvider } from "../backtest/context"
import { RunResultTable } from "../backtest/results"

export default function TradingControl() {
	const { loadAquaTradingInfo } = window.electronAPI
	const backtestConfig = useAtomValue(backtestConfigAtom)
	const currentBoards = excludedBoards(useAtomValue(realMarketConfigSchemaAtom))

	const setRealConfigEditModal = useSetAtom(realConfigEditModalAtom)

	const { isAutoRocket, handleToggleAutoRocket } = useToggleAutoRealTrading()

	const { data, isLoading } = useQuery({
		queryKey: ["load-aqua-trading-info"],
		queryFn: () => loadAquaTradingInfo(),
		refetchInterval: 7 * 1000,
	})

	const csvFileName = useAtomValue(csvFileNameAtom)

	return (
		<>
			<div className="mx-auto w-full">
				<div className="flex items-center gap-2">
					<div className="inline-flex items-stretch">
						<TradeCtrlBtn
							className="rounded-r-none"
							onClick={async () => {
								await handleToggleAutoRocket(true)
							}}
						/>
						<DropdownMenu>
							<DropdownMenuTrigger asChild>
								<Button
									variant="outline"
									className="rounded-l-none px-2"
									aria-label="配置运行参数"
								>
									<ChevronDown className="size-4" />
								</Button>
							</DropdownMenuTrigger>
							<DropdownMenuContent align="start">
								<DropdownMenuItem
									disabled={isAutoRocket}
									onSelect={() => setRealConfigEditModal(true)}
								>
									<Settings className="mr-2 size-4" />
									配置运行参数
								</DropdownMenuItem>
							</DropdownMenuContent>
						</DropdownMenu>
					</div>
					<div className="flex items-center gap-3 ml-2">
						<div className="h-6 w-[2px] bg-neutral-300" />

						<Button
							variant="link"
							onClick={() =>
								document
									.getElementById("buy-black-list")
									?.scrollIntoView({ behavior: "smooth" })
							}
							className="font-bold px-0"
						>
							买入黑名单
						</Button>

						<span className="text-neutral-400">/</span>

						<Button
							variant="link"
							onClick={() =>
								document
									.getElementById("trading-plan")
									?.scrollIntoView({ behavior: "smooth" })
							}
							className="font-bold px-0"
						>
							交易计划
						</Button>
					</div>
				</div>

				<div
					role="status"
					className="mt-3 flex flex-wrap items-center gap-3 text-sm"
				>
					<Badge variant={isAutoRocket ? "default" : "outline"}>
						{isAutoRocket ? "策略调度已开启" : "策略调度未开启"}
					</Badge>
					<span className="text-muted-foreground">
						券商未接入 · 仅更新数据和计算选股结果，不提交委托
					</span>
					{csvFileName === "最新选股结果" && (
						<span className="text-muted-foreground">
							当前过滤板块：{currentBoards}
							{data?.lastBoards && data.lastBoards !== currentBoards && (
								<span
									className="ml-2 text-amber-700 dark:text-amber-400"
									role="alert"
								>
									上次选股过滤板块：{data.lastBoards}
									。请等待重新选股后再核对结果。
								</span>
							)}
						</span>
					)}
				</div>
				<hr className="my-2" />
				<RealResultProvider>
					<div className="space-y-2 xl:space-y-3">
						<RunResultTable mode="real" selectionEndTime={data?.endTime} />
						{csvFileName !== "策略实盘状态" ? (
							<div className="text-muted-foreground flex items-center gap-2 pt-1 mb-2 text-sm">
								查看最新选股结果。预计股数和资金分配，以回测初始资金
								<Badge>
									￥
									{backtestConfig.initial_cash
										.toString()
										.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}
								</Badge>
								预估
							</div>
						) : (
							<></>
						)}
						{data?.duration > 0 && !isLoading && (
							<div className="text-muted-foreground space-y-1 text-sm">
								<Badge variant="secondary" className="mr-2">
									选股结果信息
								</Badge>
								启动：
								<span>{data?.startTime}</span>
								，完成：
								<span>{data?.endTime}</span>，耗时：
								<span>{data?.duration}</span>
								s。 选股检查时间：
								<span>{data?.wakeTime}</span>
							</div>
						)}
					</div>
				</RealResultProvider>
			</div>
		</>
	)
}
