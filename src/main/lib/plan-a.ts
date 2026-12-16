import fs from "node:fs"
import path from "node:path"
import { checkWineRuntime } from "@/main/utils/wine-kernel.js"
import { CONFIG_PATH } from "@/main/store/index.js"

// Plan A 的本地检查不代表已连接券商，也不写入 qmt_connect_ok。
export const supportsSelection =
	process.platform === "win32" ||
	(process.platform === "linux" && process.arch === "x64")

function hasWeight(row: any): boolean {
	if (!row || !(Number(row.cap_weight ?? 1) > 0)) return false
	return !Array.isArray(row.strategy_list) || row.strategy_list.some(hasWeight)
}

export function checkPlanAConfig(requireStrategies = false, checkFiles = true) {
	if (!supportsSelection)
		throw new Error("策略调度支持 Windows 和 Linux x86_64")
	const linux = process.platform === "linux"
	if (linux) checkWineRuntime()
	const config = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8"))
	const market = config.real_market_config
	if (market?.qmt_mode !== "planA")
		throw new Error("请先在运行配置中选择券商特邀模式")
	if (
		typeof market.account_id !== "string" ||
		!market.account_id.trim() ||
		market.account_id.trim() === "0"
	)
		throw new Error("请填写主账户的资金账号")
	if (
		requireStrategies &&
		!["filter_kcb", "filter_cyb", "filter_bj"].every((key) => key in market)
	)
		throw new Error("请先在运行配置中保存板块过滤设置")
	const root = linux ? "" : market.qmt_path
	if (!linux) {
		if (
			!root ||
			!path.isAbsolute(root) ||
			!fs
				.statSync(path.join(root, "bin.x64"), { throwIfNoEntry: false })
				?.isDirectory()
		)
			throw new Error("请选择包含 bin.x64 的券商大 QMT 安装目录")
		if (!String(market.qmt_port ?? "").trim())
			throw new Error("请完善 QMT 端口配置")
	}
	const data = config.settings?.all_data_path
	if (!data || !path.isAbsolute(data)) throw new Error("请先设置数据目录")
	if (checkFiles)
		for (const name of ["fuel", "fusion"]) {
			const file = path.join(data, "code", name, name + ".exe")
			const stat = fs.statSync(file, { throwIfNoEntry: false })
			if (!stat?.isFile() || !stat.size)
				throw new Error("缺少内核文件 " + path.basename(file))
		}
	if (requireStrategies) {
		const strategies = config.pos_mgmt?.strategies
		if (!Array.isArray(strategies) || !strategies.some(hasWeight))
			throw new Error("请先保存至少一个权重大于零的策略")
	}
	return JSON.stringify([market.account_id, root, data, "pos"])
}
