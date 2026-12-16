export const boards = [
	["filter_kcb", "科创板", "kcb"],
	["filter_cyb", "创业板", "cyb"],
	["filter_bj", "北交所", "bj"],
] as const

type Filters = Partial<Record<(typeof boards)[number][0], unknown>>

// electron-store 保存布尔值，表单使用 "0"/"1"。缺失时沿用客户端的保守默认值。
function flag(value: unknown): "0" | "1" {
	return value === false || value === 0 || value === "0" || value === "false"
		? "0"
		: "1"
}

export function boardFields(config: Filters) {
	return {
		filter_kcb: flag(config.filter_kcb),
		filter_cyb: flag(config.filter_cyb),
		filter_bj: flag(config.filter_bj),
	}
}

export function excludedBoards(config: Filters) {
	return (
		boards
			.filter(([key]) => flag(config[key]) === "1")
			.map(([, name]) => name)
			.join("、") || "无"
	)
}

// Fusion 3.1 的 flag.config 是多组策略说明。只识别独立的板块行，忽略因子里的“板块过滤”。
export function lastExcludedBoards(config: unknown) {
	if (typeof config !== "string") return null
	const lines = config
		.split(/\r?\n/)
		.filter((line) => /^\s*→\s*板块过滤/.test(line))
	const values = new Set<string>()
	for (const line of lines) {
		const match = line.match(/[:：]\s*\[([^\]]*)\]\s*$/)
		if (!match) return null
		const items = match[1].trim()
			? match[1]
					.split(",")
					.map((item) => item.trim().replace(/^['"]|['"]$/g, ""))
			: []
		if (items.some((item) => !boards.some(([, , code]) => code === item)))
			return null
		values.add(
			boards
				.filter(([, , code]) => items.includes(code))
				.map(([, name]) => name)
				.join("、") || "无",
		)
	}
	return values.size === 1 ? [...values][0] : null
}
