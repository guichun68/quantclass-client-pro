import { BacktestDialog } from "@/renderer/components/backtest-dialog"
import { useFusionManager } from "@/renderer/hooks/useFusionManager"
import { CircleCheck } from "lucide-react"
import FusionStrategyLibrary from "@/renderer/page/library/fusion"

export default function StrategyLibraryHub() {
	const {fusion}=useFusionManager()
	const total=fusion.reduce((sum,row)=>sum+(row.cap_weight??0),0)
	return (
		<div className="h-full flex flex-col space-y-3">
			<div className="flex flex-wrap items-center gap-3 text-sm">
				<strong className="w-52 rounded-md border px-3 py-2">策略库</strong>
				<span className="inline-flex items-center gap-1 rounded-md bg-blue-500 px-2 py-1 text-white"><CircleCheck size={14}/>已启用</span>
				<span className="text-blue-600 dark:text-blue-400">客户端使用当前策略库进行回测和实盘选股</span>
				<span className="ml-auto font-medium">已分配 {Number((total*100).toFixed(4))}%</span>
			</div>
			<div className="min-h-0 flex-1">
				<FusionStrategyLibrary />
			</div>
			<BacktestDialog />
		</div>
	)
}
