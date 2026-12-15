import fs from "node:fs"
import path from "node:path"
import { app, dialog } from "electron"
import Store from "electron-store"
import { ROCKET_STR_INFO_PATH } from "../store/index.js"

type Row = Record<string, any>
type Library = {
	strategies?: Row[]
	strategy_list?: Row[]
	[key: string]: unknown
}
type Config = {
	settings?: { libraryType?: string }
	select_stock?: Library
	pos_mgmt?: Library
	fusionMigrationV1?: { source: string; backup: string }
	fusionEditorV1?: Row[]
}

function rows(value: unknown): Row[] {
	if (value === undefined) return []
	if (
		!Array.isArray(value) ||
		value.some(
			(item) => !item || typeof item.name !== "string" || !item.name.trim(),
		)
	)
		throw new Error("策略库格式异常，请先检查备份和配置文件")
	return value
}

// 本地缓存保留编辑器字段。缓存为空时，从内核配置恢复类型和嵌套结构。
function restore(item: Row): Row {
	if (Array.isArray(item.strategy_pool))
		return {
			...item,
			type: "pos",
			strategy_pool: rows(item.strategy_pool).map(restore),
		}
	if (Array.isArray(item.strategy_list))
		return {
			...item,
			type: "group",
			strategy_list: rows(item.strategy_list).map(restore),
		}
	return { ...item, type: "select" }
}

// 以磁盘中的实际权重为准。只在名称和顺序一致时补回界面专用字段。
function pickRows(value: unknown, cache: unknown) {
	const saved = rows(value)
	const ui = rows(cache)
	if (!saved.length) return ui
	if (saved.length !== ui.length || saved.some((s, i) => s.name !== ui[i].name))
		return saved
	return saved.map((row, i) => {
		const merged = { ...row }
		for (const key of [
			"split_order_amount",
			"buy_time",
			"sell_time",
			"isFold",
			"update_time",
			"calc_time",
			"info",
			"stock_timing",
			"stock_timing_list",
		]) {
			if (!(key in merged) && key in ui[i]) merged[key] = ui[i][key]
		}
		for (const field of ["strategy_pool", "strategy_list"]) {
			if (Array.isArray(row[field]))
				merged[field] = pickRows(row[field], ui[i][field])
		}
		return merged
	})
}

// 旧列表无导入边界。可用一次性的本地分组说明，只有名称和顺序完全匹配才采用。
type Layout = { name: string; members: string[] }[]
export function groupLegacy(selected: Row[], layout?: Layout) {
	if (!selected.length) return []
	const matches =
		Array.isArray(layout) &&
		layout.length &&
		layout.every(
			(g) =>
				typeof g?.name === "string" &&
				g.name.trim() &&
				Array.isArray(g.members) &&
				g.members.length,
		) &&
		JSON.stringify(layout.flatMap((g) => g.members)) ===
			JSON.stringify(selected.map((s) => s.name))
	const groups: Layout =
		matches && layout
			? layout
			: [{ name: "迁入的选股策略", members: selected.map((s) => s.name) }]
	let start = 0
	return groups.map((g) => {
		const list = selected.slice(start, start + g.members.length)
		start += list.length
		const weights = list.map((s) => Number(s.cap_weight ?? 1))
		if (weights.some((w) => !Number.isFinite(w) || w < 0))
			throw new Error("策略权重无效，迁移已停止")
		const total = weights.reduce((a, b) => a + b, 0)
		return {
			type: "group",
			name: g.name,
			cap_weight: total,
			isFold: false,
			strategy_list: list.map((s, i) => ({
				...restore(s),
				cap_weight: total ? weights[i] / total : list.length === 1 ? 1 : 0,
			})),
		}
	})
}

export function planMigration(
	config: Config,
	local: Row,
	choose: (a: Row[], b: Row[]) => "select" | "pos",
	layout?: Layout,
) {
	if (config.fusionMigrationV1) {
		const saved = rows(config.fusionEditorV1 ?? config.pos_mgmt?.strategies)
		return { source: "pos", strategies: saved.map(restore), migrate: false }
	}
	const position = pickRows(config.pos_mgmt?.strategies, local.fusion)
	const selected = pickRows(
		config.select_stock?.strategy_list,
		local.selectStockStrategy25,
	)
	const source = selected.length
		? position.length
			? choose(selected, position)
			: "select"
		: "pos"
	const strategies =
		source === "select" ? groupLegacy(selected, layout) : position.map(restore)
	return { source, strategies, migrate: true }
}

function chooseSource(select: Row[], pos: Row[]): "select" | "pos" {
	const preview = (items: Row[]) =>
		items
			.slice(0, 4)
			.map((v) => v.name)
			.join("、") + (items.length > 4 ? "…" : "")
	const answer = dialog.showMessageBoxSync({
		type: "question",
		title: "统一策略库",
		message: "两个策略库都有数据，请选择要继续使用的一套",
		detail: `选股库（${select.length} 项）  ${preview(select)}\n仓管库（${pos.length} 项）  ${preview(pos)}\n\n所选策略和回测参数将用于回测与选股。两套原始数据都会备份，不自动合并权重。`,
		buttons: ["迁入选股库", "保留仓管库", "暂不迁移"],
		defaultId: 2,
		cancelId: 2,
		noLink: true,
	})
	if (answer !== 0 && answer !== 1) throw new Error("已取消迁移，原配置未改动")
	return answer === 0 ? "select" : "pos"
}

export function prepareLibrary(local: Row) {
	const store = new Store<Config>()
	const config = store.store as Config
	const layoutFile = path.join(app.getPath("userData"), "fusion-groups.json")
	const layout =
		!config.fusionMigrationV1 && fs.existsSync(layoutFile)
			? JSON.parse(fs.readFileSync(layoutFile, "utf8"))
			: undefined
	const plan = planMigration(config, local, chooseSource, layout)
	if (!plan.migrate) return plan
	const parent = path.join(app.getPath("userData"), "migrations")
	fs.mkdirSync(parent, { recursive: true })
	const backup = fs.mkdtempSync(path.join(parent, "fusion-v1-"))
	const { select_stock, pos_mgmt } = config
	fs.writeFileSync(
		path.join(backup, "libraries.json"),
		JSON.stringify(
			{
				libraryType: config.settings?.libraryType,
				select_stock,
				pos_mgmt,
				local,
			},
			null,
			2,
		),
		{ mode: 0o600, flag: "wx" },
	)
	if (fs.existsSync(ROCKET_STR_INFO_PATH))
		fs.copyFileSync(
			ROCKET_STR_INFO_PATH,
			path.join(backup, "real_market_25.json"),
		)
	const next: Library = { ...pos_mgmt }
	if (plan.source === "select") {
		for (const field of [
			"start_date",
			"end_date",
			"initial_cash",
			"backtest_name",
			"re_timing",
			"n_jobs",
		]) {
			if (select_stock && Object.hasOwn(select_stock, field))
				next[field] = select_stock[field]
			else delete next[field]
		}
	}
	next.strategies = plan.strategies
	// 单次写入，迁移标记与目标策略库同时生效。保留旧字段供回查。
	store.store = {
		...config,
		settings: { ...config.settings, libraryType: "pos" },
		pos_mgmt: next,
		fusionMigrationV1: { source: plan.source, backup },
		fusionEditorV1: plan.strategies,
	}
	return plan
}
