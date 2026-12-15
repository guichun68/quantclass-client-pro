/**
 * quantclass-client
 * Copyright (c) 2025 量化小讲堂
 *
 * Licensed under the Business Source License 1.1 (BUSL-1.1).
 * Additional Use Grant: None
 * Change Date: 2028-08-22 | Change License: GPL-3.0-or-later
 * See the LICENSE file and https://mariadb.com/bsl11/
 */

// import { scan } from "react-scan"

import { toast } from "sonner"
import { ThemesProvider } from "@/renderer/components/providers"
import { ThemeWrapper } from "@/renderer/components/theme-wrapper"
import { Toaster as Sonner } from "@/renderer/components/ui/sonner"
import BaseErrorBoundary from "@/renderer/context/base-error-boundary"
import { createRoot } from "react-dom/client"

import "./worker"

import dayjs from "dayjs"
import "dayjs/locale/zh-cn"

import "./global.css"
import "./themes.css"

dayjs.locale("zh-cn")

// if (typeof window !== "undefined") {
// 	scan({
// 		enabled: true,
// 		log: true, // logs render info to console (default: false)
// 	})
// }

const container = document.getElementById("app")!
const root = createRoot(container)

// 在加载任何 atomWithStorage 和启动自动保存前完成一次性迁移。
async function start() {
	const local: Record<string, unknown> = {}
	for (const key of [
		"fusion",
		"selectStockStrategy25",
		"libraryType",
		"rebTimeConfig",
		"backtestConfig",
		"reTiming",
		"selectStockStrategyInfo25",
	]) {
		const value = localStorage.getItem(key)
		if (value !== null) {
			try {
				local[key] = JSON.parse(value)
			} catch {
				local[key] = value
			}
		}
	}
	const result = await window.electronAPI.prepareFusionLibrary(local)
	localStorage.setItem("fusion", JSON.stringify(result.strategies))
	localStorage.setItem("libraryType", JSON.stringify("pos"))
	const { default: App } = await import("./app")
	root.render(
		<ThemesProvider
			attribute="class"
			defaultTheme="system"
			enableSystem
			storageKey="ui-theme"
			// disableTransitionOnChange
		>
			<ThemeWrapper>
				<BaseErrorBoundary>
					<App />
					<Sonner position="top-center" visibleToasts={4} richColors />
				</BaseErrorBoundary>
			</ThemeWrapper>
		</ThemesProvider>,
	)
	if (result.migrate && result.source === "select") {
		toast.success(`已迁入 ${result.strategies.length} 个策略集，原配置已备份`)
	}
}
start().catch((error) => {
	root.render(
		<main className="p-8 space-y-4">
			<h1>策略库初始化已停止</h1>
			<p>{String(error?.message ?? error)}</p>
			<button type="button" onClick={() => location.reload()}>
				重新检查
			</button>
			<button type="button" className="ml-6" onClick={() => window.close()}>
				关闭窗口
			</button>
		</main>,
	)
})
