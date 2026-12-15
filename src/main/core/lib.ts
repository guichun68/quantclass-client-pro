/**
 * quantclass-client
 * Copyright (c) 2025 量化小讲堂
 *
 * Licensed under the Business Source License 1.1 (BUSL-1.1).
 * Additional Use Grant: None
 * Change Date: 2028-08-22 | Change License: GPL-3.0-or-later
 * See the LICENSE file and https://mariadb.com/bsl11/
 */

import fs from "node:fs/promises"
import store from "../store/index.js"
import { hasWindowsKernel, usesWine } from "../utils/wine-kernel.js"
import { getKernalPath } from "../utils/common.js"
import { PACKAGE_INFO } from "../vars.js"

export async function getKernelVersion(kernal = "fuel") {
	try {
		const codePath = await store.getAllDataPath("code", true)
		const marker = (await fs.readdir(codePath)).find(
			(file) => file.startsWith(kernal + "_") && file.endsWith(".yml"),
		)
		if (!marker) return "暂无内核"
		const exe = await getKernalPath(kernal)
		if (usesWine(kernal) && !(await hasWindowsKernel(exe))) return "暂无内核"
		if (!(await fs.stat(exe)).isFile()) return "暂无内核"
		return marker.slice(0, -4)
	} catch (error) {
		return "暂无内核"
	}
}

/**
 * 检查本地的客户端版本，包括 Python Kernal 和客户端版本
 */
export async function getAppAndKernalVersions() {
	const defaultVersion = "暂无内核"
	try {
		const { version } = PACKAGE_INFO
		const fuelVersion = await getKernelVersion("fuel")
		const fusionVersion = await getKernelVersion("fusion")
		const rocketVersion = "未接入"
		const scmVersion = await getKernelVersion("scm")
		const clientVersion = version

		return {
			fuelVersion,
			clientVersion,
			fusionVersion,
			rocketVersion,
			scmVersion,
		}
	} catch (error) {
		const { version } = PACKAGE_INFO

		return {
			clientVersion: version,
			fuelVersion: defaultVersion,
			fusionVersion: defaultVersion,
			rocketVersion: defaultVersion,
			scmVersion: defaultVersion,
		}
	}
}
