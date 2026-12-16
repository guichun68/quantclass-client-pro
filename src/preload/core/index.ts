/**
 * quantclass-client
 * Copyright (c) 2025 量化小讲堂
 *
 * Licensed under the Business Source License 1.1 (BUSL-1.1).
 * Additional Use Grant: None
 * Change Date: 2028-08-22 | Change License: GPL-3.0-or-later
 * See the LICENSE file and https://mariadb.com/bsl11/
 */

import type { IRes } from "@/main/server/types/index.js"
import { ipcRenderer } from "electron"

type ScheduleState = {
	selection: boolean
	history: boolean
	minutes: boolean
}

export const coreIPC = {
	reportError: (cb: (res: IRes) => void) =>
		ipcRenderer.on("report-msg", (_event, res: IRes) => cb(res)),
	removeReportErrorListener: () => {
		ipcRenderer.removeAllListeners("report-msg")
	},
	toggleHandler: (isUpdating: boolean) =>
		ipcRenderer.invoke("toggle-handle", isUpdating),
	syncNetworkStatus: (isOnline: boolean) => {
		ipcRenderer.send("sync-network-status", isOnline)
	},
	scheduleSnapshot: () =>
		ipcRenderer.invoke("schedule-snapshot") as Promise<ScheduleState>,
	onScheduleChanged: (cb: (state: ScheduleState) => void) => {
		const listener = (
			_event: Electron.IpcRendererEvent,
			state: ScheduleState,
		) => cb(state)
		ipcRenderer.on("schedule-changed", listener)
		return () => {
			ipcRenderer.removeListener("schedule-changed", listener)
		}
	},
	onSelectionPaused: (cb: (reason: string) => void) => {
		const listener = (_event: Electron.IpcRendererEvent, reason: string) =>
			cb(reason)
		ipcRenderer.on("selection-paused", listener)
		return () => {
			ipcRenderer.removeListener("selection-paused", listener)
		}
	},
	setAutoTrading: (isAutoTrading: boolean, mode: "fast" | "stable") => {
		return ipcRenderer.invoke("set-auto-trading", isAutoTrading, mode)
	},
	toggleMinDataSchedule: (options: {
		isOn: boolean
		mode?: "fast" | "stable"
	}) => ipcRenderer.invoke("toggle-min-data-schedule", options),
	onMinDataScheduleStatus: (
		callback: (
			event: Electron.IpcRendererEvent,
			status: { type: string; task?: string; reason?: string },
		) => void,
	) => {
		ipcRenderer.on("min-data-schedule-status", callback)
	},
	removeMinDataScheduleStatusListener: () => {
		ipcRenderer.removeAllListeners("min-data-schedule-status")
	},
}
