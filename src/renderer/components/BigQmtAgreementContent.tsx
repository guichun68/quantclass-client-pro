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

export function BigQmtAgreementContent() {
	return (
		<div className="space-y-4 text-sm leading-6">
			<h3 className="font-semibold">默认模式（Plan X）</h3>
			<p>
				手动填写资金账号、QMT
				安装路径和导出目录。切换模式后原有的默认模式配置会保留。
			</p>
			<h3 className="font-semibold">券商特邀（Plan A）</h3>
			<p>
				{isLinux
					? "仅适用于合作券商已受邀的主账户。在 Linux 上只需填写账户号，无需选择 QMT 安装目录。"
					: "仅适用于合作券商已受邀的主账户。请升级券商大 QMT 终端，选择安装目录并填写账户号。此模式不使用 miniQMT。"}
			</p>
			<p>本地版只检查配置、更新数据并调度选股。券商委托尚未接入，不会下单。</p>
		</div>
	)
}
