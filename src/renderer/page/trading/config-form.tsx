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
import { BigQmtConfirmDialog } from "@/renderer/components/BigQmtConfirmDialog"
import { CiccBseNoticeDialog } from "@/renderer/components/CiccBseNoticeDialog"
import { ClearFactorCacheConfirmDialog } from "@/renderer/components/ClearFactorCacheConfirmDialog"
import { PerformanceModeSelectTabs } from "@/renderer/components/select-tabs"
import { Badge } from "@/renderer/components/ui/badge"
import { Button } from "@/renderer/components/ui/button"
import ButtonTooltip from "@/renderer/components/ui/button-tooltip"
// import { Card, CardContent, CardFooter } from "@/renderer/components/ui/card"
import DatePicker from "@/renderer/components/ui/date-picker"
import {
	Form,
	FormControl,
	FormField,
	FormItem,
	FormLabel,
	FormMessage,
} from "@/renderer/components/ui/form"
import { Input } from "@/renderer/components/ui/input"
import {
	RadioGroup,
	RadioGroupItem,
} from "@/renderer/components/ui/radio-group"
import { TabsContent } from "@/renderer/components/ui/tabs"
// import { ScrollArea } from "@/renderer/components/ui/scroll-area"
import { usePermissionCheck, useToggleAutoRealTrading } from "@/renderer/hooks"
import {
	mainAccount,
	updateMain,
	type TradingMode,
} from "@/renderer/utils/trading-mode"
import {
	ciccBseNoticeDismissedAtom,
	realMarketConfigSchemaAtom,
} from "@/renderer/store/storage"
import { userAtom } from "@/renderer/store/user"
import { getBrokerNameByAccountId } from "@/renderer/utils/broker"
import { zodResolver } from "@hookform/resolvers/zod"
import { boardFields } from "@/shared/lib/selection-boards"
import dayjs from "dayjs"
import { useDebounceFn } from "etc-hooks"
import { realConfigEditModalAtom } from "@/renderer/store"
import { useAtom, useAtomValue, useSetAtom } from "jotai"
import {
	ChevronRight,
	CircleHelp,
	Folder,
	Monitor,
	Save,
	Trash2,
} from "lucide-react"
import { useEffect, useMemo, useState } from "react"
import { useForm } from "react-hook-form"
import { toast } from "sonner"
import { z } from "zod"

const { setStoreValue, getStoreValue, rendererLog, openUrl } =
	window.electronAPI

const QmtConfigFieldsSchema = z.object({
	qmt_path: z.string().trim(),
	exported_dir: z.string(),
	account_id: z.string().trim().min(1, { message: "账户号未填写" }),
	qmt_port: z.string(),
	qmt_mode: z.enum(["planX", "planA"]),
	ws_host: z.string(),
	ws_port: z.string(),
})

function refineQmtConfig(
	data: z.infer<typeof QmtConfigFieldsSchema>,
	ctx: z.RefinementCtx,
) {
	if (isLinux && data.qmt_mode === "planA") return
	if (!data.qmt_path)
		ctx.addIssue({
			code: "custom",
			path: ["qmt_path"],
			message: "请选择 QMT 安装路径",
		})
	if (!data.qmt_port.trim())
		ctx.addIssue({
			code: "custom",
			path: ["qmt_port"],
			message: "QMT 端口号未填写",
		})
	if (data.qmt_mode === "planX" && !data.exported_dir.trim()) {
		ctx.addIssue({
			code: "custom",
			path: ["exported_dir"],
			message: "请选择 QMT 导出目录",
		})
	}
}

export const QmtConfigSchema =
	QmtConfigFieldsSchema.superRefine(refineQmtConfig)

const RealMarketFormSchema = z.object({
	date_start: z.date().optional(),
	message_robot_url: z.string().optional(),
	filter_kcb: z.enum(["0", "1"]),
	filter_cyb: z.enum(["0", "1"]),
	filter_bj: z.enum(["0", "1"]),
	// -- 均衡-EQUAL，性能-PERFORMANCE，节能-ECONOMY
	performance_mode: z.enum(["EQUAL", "PERFORMANCE", "ECONOMY"]),
	// -- 开盘是否挂涨停卖出: "1" 启用，"0" 禁用
	use_open_sell: z.enum(["0", "1"]),
	reverse_repo_keep: z.union([z.string(), z.number()]).refine(
		(value) => {
			const numValue =
				typeof value === "string" ? Number.parseFloat(value) : value
			return !Number.isNaN(numValue) && numValue >= 0
		},
		{ message: "逆回购保留金额必须是一个大于等于0的数字" },
	),
})

export const RealMarketConfigSchema = RealMarketFormSchema.merge(
	QmtConfigFieldsSchema,
).superRefine(refineQmtConfig)

type FormData = z.infer<typeof RealMarketFormSchema>
type QmtFormData = z.infer<typeof QmtConfigSchema>

interface TradingConfigFormProps {
	onGoToQmt?: () => void
}

export function TradingConfigForm({ onGoToQmt }: TradingConfigFormProps) {
	const { selectDirectory, createRealTradingDir, clearFactorCache } =
		window.electronAPI
	const { user } = useAtomValue(userAtom)

	const { checkWithToast } = usePermissionCheck()
	const [choosing, setChoosing] = useState(false)
	const [realMarketConfig, setRealMarketConfig] = useAtom(
		realMarketConfigSchemaAtom,
	)

	const { isAutoRocket, handleToggleAutoRocket } = useToggleAutoRealTrading()
	const [busy, setBusy] = useState(false)
	const [status, setStatus] = useState("")
	const setOpen = useSetAtom(realConfigEditModalAtom)
	const [ciccDismissed, setCiccDismissed] = useAtom(ciccBseNoticeDismissedAtom)
	const [showCiccNotice, setShowCiccNotice] = useState(false)
	const [factorCacheConfirmOpen, setFactorCacheConfirmOpen] = useState(false)
	const [bigQmtConfirmOpen, setBigQmtConfirmOpen] = useState(false)

	const [ready, setReady] = useState(false)
	const [drafts, setDrafts] = useState<
		Partial<Record<TradingMode, QmtFormData>>
	>({})
	const defaultValues = useMemo(() => {
		const isCicc =
			getBrokerNameByAccountId(realMarketConfig.account_id ?? "") === "中金"
		return {
			date_start:
				typeof realMarketConfig.date_start === "string"
					? new Date(realMarketConfig.date_start)
					: realMarketConfig.date_start,
			message_robot_url: realMarketConfig.message_robot_url ?? "",
			filter_kcb: realMarketConfig.filter_kcb,
			filter_cyb: realMarketConfig.filter_cyb,
			filter_bj: isCicc ? "1" : realMarketConfig.filter_bj,
			performance_mode: realMarketConfig.performance_mode ?? "EQUAL",
			use_open_sell: realMarketConfig.use_open_sell ?? "0",
			reverse_repo_keep: realMarketConfig.reverse_repo_keep ?? 1000,
		}
	}, [realMarketConfig])

	const qmtDefaultValues = useMemo(
		() => ({
			qmt_path: realMarketConfig.qmt_path ?? "",
			account_id: realMarketConfig.account_id ?? "",
			qmt_port: realMarketConfig.qmt_port ?? "58610",
			qmt_mode:
				realMarketConfig.qmt_mode === "planA"
					? ("planA" as const)
					: ("planX" as const),
			exported_dir: "",
			ws_host: realMarketConfig.ws_host ?? "",
			ws_port: realMarketConfig.ws_port ?? "",
		}),
		[realMarketConfig],
	)

	const form = useForm<FormData>({
		mode: "onChange",
		resolver: zodResolver(RealMarketFormSchema),
		defaultValues,
	})

	const qmtForm = useForm<QmtFormData>({
		mode: "onChange",
		resolver: zodResolver(QmtConfigSchema),
		defaultValues: qmtDefaultValues,
	})

	const qmtAccountId = qmtForm.watch("account_id")
	const qmtMode = qmtForm.watch("qmt_mode")
	const invited = qmtMode === "planA"
	const linuxSelection = invited && isLinux
	const isCiccBroker = getBrokerNameByAccountId(qmtAccountId ?? "") === "中金"
	const isQmtCiccBroker =
		getBrokerNameByAccountId(qmtAccountId ?? "") === "中金"

	const switchMode = (mode: TradingMode) => {
		if (!ready || mode === qmtMode) return
		setStatus("")
		setDrafts({ ...drafts, [qmtMode]: qmtForm.getValues() })
		qmtForm.reset(drafts[mode])
	}

	useEffect(() => {
		if (isCiccBroker) {
			form.setValue("filter_bj", "1")
		}
	}, [isCiccBroker, form])

	const ensureCanEditConfig = async () => {
		if (
			!checkWithToast({
				requireMember: true,
				windowsOnly: !isLinux,
				onlyIn2025: true,
			}).isValid
		) {
			return false
		}
		if (!ready) return false
		if (isAutoRocket) {
			toast.dismiss()
			toast.warning("请先暂停策略调度，再进行配置")
			return false
		}
		return true
	}

	const persistQmtConfig = async () => {
		const values = QmtConfigSchema.parse(qmtForm.getValues())
		const existing = (await getStoreValue("real_market_config", {})) ?? {}
		const fields = {
			account_id: values.account_id,
			qmt_path: values.qmt_path,
			qmt_mode: values.qmt_mode,
			qmt_port: values.qmt_port,
			ws_host: values.ws_host,
			ws_port: values.ws_port,
		}
		if (existing.qmt_mode !== "planA" && existing.qmt_mode !== "planX") {
			delete existing.account_id
			delete existing.qmt_path
		}
		if (values.qmt_mode === "planX") {
			const accounts = (await getStoreValue("accounts", {})) ?? {}
			await setStoreValue("accounts", updateMain(accounts, values))
		}
		const nextStore = {
			...existing,
			...(values.qmt_mode === "planA" ? fields : { qmt_mode: "planX" }),
			...(isQmtCiccBroker ? { filter_bj: true } : {}),
		}
		await setStoreValue("qmt_connect_ok", false)

		if (isQmtCiccBroker) {
			form.setValue("filter_bj", "1")
		}

		await setStoreValue("real_market_config", nextStore)
		qmtForm.reset(values)
		setRealMarketConfig((prev) => ({
			...prev,
			...values,
			...(isQmtCiccBroker ? { filter_bj: "1" } : {}),
		}))
	}

	const ensureQmtConfigValid = async (
		options: { redirectOnFailure?: boolean } = {},
	) => {
		const { redirectOnFailure = false } = options
		const isValid = await qmtForm.trigger()
		if (!isValid) {
			toast.error(redirectOnFailure ? "请先完善 QMT 配置" : "QMT 配置不合法")
			await rendererLog(
				"error",
				`QMT 配置表单数据不合法: ${JSON.stringify(qmtForm.formState.errors)}`,
			)
			if (redirectOnFailure) onGoToQmt?.()
			return false
		}
		return true
	}

	const handleSave = async () => {
		try {
			if (!(await ensureCanEditConfig())) return false

			const isValid = await form.trigger()
			if (!isValid) {
				toast.error("表单数据不合法")
				await rendererLog(
					"error",
					`实盘配置表单数据不合法: ${JSON.stringify(form.formState.errors)}`,
				)
				return false
			}

			const savedMode = await getStoreValue("real_market_config.qmt_mode", "")
			if (
				qmtMode !== savedMode ||
				qmtForm.formState.isDirty ||
				qmtForm.getValues("account_id") !== realMarketConfig.account_id ||
				qmtForm.getValues("qmt_path") !== realMarketConfig.qmt_path
			) {
				if (!(await ensureQmtConfigValid({ redirectOnFailure: true })))
					return false
				await persistQmtConfig()
			}
			await createRealTradingDir()

			const values = form.getValues()
			const existing = ((await getStoreValue("real_market_config", {})) ??
				{}) as Record<string, unknown>

			// -- 处理 start_date，确保保存的是字符串；QMT 字段沿用已有配置
			const { date_start, ...restValues } = values
			const formattedValues = {
				...existing,
				...restValues,
				filter_kcb: values.filter_kcb !== "0",
				filter_cyb: values.filter_cyb !== "0",
				filter_bj: values.filter_bj !== "0",
				date_start: date_start
					? dayjs(date_start).format("YYYY-MM-DD")
					: existing.date_start,
			}

			await setStoreValue("real_market_config", formattedValues)
			setRealMarketConfig((prev) => ({
				...prev,
				...values,
			}))

			toast.success("运行配置已保存，板块过滤将在下次选股时生效")
			return true
		} catch (error) {
			toast.error("实盘配置保存失败")
			return false
		}
	}

	const handleSaveQmt = async () => {
		try {
			if (!(await ensureCanEditConfig())) return false

			if (!(await ensureQmtConfigValid())) return false

			await persistQmtConfig()

			toast.success("QMT 配置保存成功")
			return true
		} catch (error) {
			toast.error("QMT 配置保存失败")
			return false
		}
	}

	const handleFolderSelect = useDebounceFn(
		async (field: "qmt_path" | "exported_dir") => {
			if (choosing) return

			setChoosing(true)
			try {
				const res = (await selectDirectory()) as string

				if (res) {
					qmtForm.setValue(field, res, {
						shouldValidate: true,
						shouldDirty: true,
					})
				}
			} finally {
				setChoosing(false)
			}
		},
		{ wait: 100 },
	)

	// biome-ignore lint/correctness/useExhaustiveDependencies:
	useEffect(() => {
		let cancelled = false
		Promise.all([
			getStoreValue("real_market_config", {}),
			getStoreValue("accounts", {}),
		])
			.then(([config, accounts]) => {
				if (cancelled) return
				const planX = {
					...qmtDefaultValues,
					...mainAccount(accounts ?? {}),
					qmt_mode: "planX" as const,
				}
				const planA = {
					...qmtDefaultValues,
					qmt_mode: "planA" as const,
					account_id:
						config?.qmt_mode === "planA" || config?.qmt_mode === "planX"
							? (config.account_id ?? "")
							: "",
					qmt_path:
						config?.qmt_mode === "planA" || config?.qmt_mode === "planX"
							? (config.qmt_path ?? "")
							: "",
				}
				const filters = boardFields(config ?? {})
				const active = config?.qmt_mode === "planA" ? planA : planX
				if (getBrokerNameByAccountId(active.account_id ?? "") === "中金") {
					filters.filter_bj = "1"
				}
				form.reset({
					...defaultValues,
					...filters,
					date_start: config?.date_start
						? dayjs(config.date_start).toDate()
						: defaultValues.date_start,
				})
				setDrafts({ planA, planX })
				qmtForm.reset(config?.qmt_mode === "planA" ? planA : planX)
				setReady(true)
			})
			.catch(() => toast.error("读取交易配置失败，请重新打开窗口"))
		return () => {
			cancelled = true
		}
	}, [])

	const runAction = async (
		action: "save" | "check" | "start",
		save: () => Promise<boolean | undefined>,
		notice: boolean,
	) => {
		if (busy) return
		if (notice && !ciccDismissed) {
			setShowCiccNotice(true)
			return
		}
		setBusy(true)
		setStatus("")
		try {
			if (
				action !== "save" &&
				!(await ensureQmtConfigValid({ redirectOnFailure: true }))
			)
				return
			if (!(await save())) return
			if (action === "save") return
			setStatus(
				action === "check"
					? "正在检查本地配置…"
					: isLinux
						? "正在准备调度，首次启动可能需要下载 Fusion…"
						: "正在启动策略调度…",
			)
			if (action === "check") {
				const result = await window.electronAPI.checkStartupQmtConfig()
				setStatus(result.detail || result.message)
				return
			}
			if (await handleToggleAutoRocket(true)) setOpen(false)
			else setStatus("未启动调度，请查看提示")
		} catch {
			setStatus("检查失败，未启动调度")
		} finally {
			setBusy(false)
		}
	}

	const renderFormActions = ({
		saveLabel,
		onSave,
		needCiccNotice,
	}: {
		saveLabel: string
		onSave: () => Promise<boolean | undefined>
		needCiccNotice: boolean
	}) => (
		<>
			<hr />
			<div className="space-y-2 text-center">
				<div className="flex justify-center gap-2">
					<Button
						size="sm"
						disabled={!ready || busy}
						onClick={() => runAction("save", onSave, needCiccNotice)}
					>
						<Save className="mr-2 size-4" />
						{saveLabel}
					</Button>
					{invited && (
						<>
							<Button
								size="sm"
								variant="outline"
								disabled={!ready || busy || isAutoRocket}
								onClick={() => runAction("check", handleSave, needCiccNotice)}
							>
								保存并检查配置
							</Button>
							<Button
								size="sm"
								variant="success"
								disabled={!ready || busy || isAutoRocket}
								onClick={() => runAction("start", handleSave, needCiccNotice)}
							>
								保存并启动调度
							</Button>
						</>
					)}
				</div>
				<p role="status" className="text-sm">
					{invited
						? status || "仅调度数据更新和选股，券商未接入，不提交委托"
						: "当前内核仅支持保存默认模式配置"}
				</p>
			</div>
		</>
	)

	return (
		// <Card className="flex-1 overflow-hidden border bg-transparent shadow-none">
		// 	<CardContent className="p-0">
		// 		<ScrollArea className="h-full">
		<>
			<Form {...form}>
				<TabsContent value="config" className="mt-4 space-y-4">
					<form
						onSubmit={(e) => e.preventDefault()}
						className="w-full space-y-4 flex flex-col gap-4"
					>
						<fieldset disabled={busy} className="contents">
							<fieldset className="space-y-3">
								<legend className="font-semibold">
									交易模式 <span className="text-destructive">*</span>
								</legend>
								<RadioGroup
									className="flex gap-6"
									value={qmtMode}
									disabled={!ready || !user?.isMember || isAutoRocket}
									onValueChange={(value) =>
										value === "planA"
											? setBigQmtConfirmOpen(true)
											: switchMode("planX")
									}
								>
									<label className="flex items-center gap-2">
										<RadioGroupItem value="planX" />
										默认模式
									</label>
									<label className="flex items-center gap-2">
										<RadioGroupItem value="planA" />
										券商特邀
									</label>
								</RadioGroup>
								<p className="text-sm text-muted-foreground">
									{linuxSelection
										? "Linux 通过 Wine 更新数据和选股。请在 QMT 配置中填写受邀账户号，无需安装 QMT。"
										: invited
											? "券商特邀 · 请在 QMT 配置中填写券商大 QMT 安装路径和受邀账户号。"
											: "默认模式 · 请在 QMT 配置中填写安装路径、账户号和导出目录。"}
								</p>
							</fieldset>
							<div className="grid grid-cols-4 gap-x-4">
								<div className="flex items-center space-x-2">
									<FormField
										name="filter_kcb"
										control={form.control}
										render={({ field }) => (
											<FormItem className="flex flex-col gap-2 items-start">
												<FormLabel className="!mt-0 flex items-center gap-1 mr-1">
													<span className="font-semibold">过滤科创板</span>{" "}
													<span className="text-destructive">*</span>
													<ButtonTooltip
														content={
															<div>
																<p>
																	选择“过滤”，系统会禁止所有策略选择对应板块的股票
																</p>
																<p>
																	选择“不过滤”，所有策略都不会过滤，如果需要针对单个策略做过滤，请参考帖子：
																	<span
																		onKeyDown={(e) => {
																			if (e.key === "Enter" || e.key === " ") {
																				e.preventDefault()
																			}
																		}}
																		onClick={() =>
																			openUrl("https://qtcls.cn/38022")
																		}
																		className="underline cursor-pointer hover:no-underline"
																	>
																		qtcls.cn/38022
																	</span>
																</p>
															</div>
														}
													>
														<CircleHelp
															className="h-4 w-4 text-muted-foreground hover:cursor-pointer"
															onClick={(e) => e.stopPropagation()}
														/>
													</ButtonTooltip>
												</FormLabel>

												<FormControl>
													<RadioGroup
														disabled={!user?.isMember}
														value={field.value}
														onValueChange={field.onChange}
														className="flex space-x-1"
													>
														<FormItem className="flex items-center space-x-1 space-y-0">
															<FormControl>
																<RadioGroupItem value="0" />
															</FormControl>
															<FormLabel
																className={`${field.value === "0" ? "font-bold" : "font-normal"}`}
															>
																不过滤
															</FormLabel>
														</FormItem>
														<FormItem className="flex items-center space-x-1 space-y-0">
															<FormControl>
																<RadioGroupItem value="1" />
															</FormControl>
															<FormLabel
																className={`${field.value === "1" ? "font-bold" : "font-normal"}`}
															>
																过滤
															</FormLabel>
														</FormItem>
													</RadioGroup>
												</FormControl>
											</FormItem>
										)}
									/>
								</div>

								<div className="flex items-center space-x-2">
									<FormField
										name="filter_cyb"
										control={form.control}
										render={({ field }) => (
											<FormItem className="flex flex-col gap-2 items-start">
												<FormLabel className="!mt-0 flex items-center gap-1">
													<span className="font-semibold">过滤创业板</span>
													<span className="text-destructive">*</span>
													<ButtonTooltip
														content={
															<div>
																<p>
																	选择“过滤”，系统会禁止所有策略选择对应板块的股票
																</p>
																<p>
																	选择“不过滤”，所有策略都不会过滤，如果需要针对单个策略做过滤，请参考帖子：
																	<span
																		onKeyDown={(e) => {
																			if (e.key === "Enter" || e.key === " ") {
																				e.preventDefault()
																			}
																		}}
																		onClick={() =>
																			openUrl("https://qtcls.cn/38022")
																		}
																		className="underline cursor-pointer hover:no-underline"
																	>
																		qtcls.cn/38022
																	</span>
																</p>
															</div>
														}
													>
														<CircleHelp
															className="h-4 w-4 text-muted-foreground hover:cursor-pointer"
															onClick={(e) => e.stopPropagation()}
														/>
													</ButtonTooltip>
												</FormLabel>

												<FormControl>
													<RadioGroup
														disabled={!user?.isMember}
														value={field.value}
														onValueChange={field.onChange}
														className="flex space-x-1"
													>
														<FormItem className="flex items-center space-x-1 space-y-0">
															<FormControl>
																<RadioGroupItem value="0" />
															</FormControl>
															<FormLabel
																className={`${field.value === "0" ? "font-bold" : "font-normal"}`}
															>
																不过滤
															</FormLabel>
														</FormItem>
														<FormItem className="flex items-center space-x-1 space-y-0">
															<FormControl>
																<RadioGroupItem value="1" />
															</FormControl>
															<FormLabel
																className={`${field.value === "1" ? "font-bold" : "font-normal"}`}
															>
																过滤
															</FormLabel>
														</FormItem>
													</RadioGroup>
												</FormControl>
											</FormItem>
										)}
									/>
								</div>

								<div className="flex items-center space-x-2">
									<FormField
										name="filter_bj"
										control={form.control}
										render={({ field }) => (
											<FormItem className="flex flex-col gap-2 items-start">
												<FormLabel className="!mt-0 flex items-center gap-1 mr-1">
													<span className="font-semibold">过滤北交所</span>{" "}
													<span className="text-destructive">*</span>
													{isCiccBroker && (
														<span className="text-yellow-600 dark:text-yellow-500 text-xs font-normal">
															（中金已强制过滤）
														</span>
													)}
												</FormLabel>

												<FormControl>
													<RadioGroup
														disabled={!user?.isMember || isCiccBroker}
														value={field.value}
														onValueChange={field.onChange}
														className="flex space-x-1"
													>
														<FormItem className="flex items-center space-x-1 space-y-0">
															<FormControl>
																<RadioGroupItem value="0" />
															</FormControl>
															<FormLabel
																className={`${field.value === "0" ? "font-bold" : "font-normal"}`}
															>
																不过滤
															</FormLabel>
														</FormItem>
														<FormItem className="flex items-center space-x-1 space-y-0">
															<FormControl>
																<RadioGroupItem value="1" />
															</FormControl>
															<FormLabel
																className={`${field.value === "1" ? "font-bold" : "font-normal"}`}
															>
																过滤
															</FormLabel>
														</FormItem>
													</RadioGroup>
												</FormControl>
											</FormItem>
										)}
									/>
								</div>

								<div className="flex items-center space-x-2">
									<FormField
										name="performance_mode"
										control={form.control}
										render={({ field }) => (
											<FormItem className="flex flex-col gap-2 items-start">
												<FormLabel className="!mt-0 flex items-center gap-1 mr-1">
													<span className="font-semibold">性能模式</span>{" "}
													<span className="text-destructive">*</span>
													<ButtonTooltip
														content={
															<div>
																<p>
																	选择"节能"，实盘使用 1/3 系统核心数进行计算
																</p>
																<p>
																	选择"均衡"，实盘使用 1/2 系统核心数进行计算
																</p>
																<p>
																	选择"性能"，实盘使用 系统核心数 - 1 进行计算
																</p>
															</div>
														}
													>
														<CircleHelp
															className="h-4 w-4 text-muted-foreground hover:cursor-pointer"
															onClick={(e) => e.stopPropagation()}
														/>
													</ButtonTooltip>
												</FormLabel>

												<FormControl>
													<PerformanceModeSelectTabs
														name="性能模式"
														defaultValue={field.value}
														onValueChange={field.onChange}
														showToast={false}
													/>
												</FormControl>
											</FormItem>
										)}
									/>
								</div>
							</div>

							<div className="grid grid-cols-2 gap-4 gap-y-6">
								<FormItem>
									<FormLabel>
										QMT 配置
										<span className="text-xs text-muted-foreground ml-1">
											QMT相关配置请在 QMT配置 中填写
										</span>
									</FormLabel>
									<Button
										type="button"
										size="sm"
										variant="outline"
										className="w-fit"
										onClick={() => onGoToQmt?.()}
									>
										<Monitor className="mr-2 h-4 w-4" />
										前往 QMT配置
										<ChevronRight className="ml-1 h-4 w-4" />
									</Button>
								</FormItem>

								<FormField
									name="date_start"
									control={form.control}
									render={({ field }) => (
										<FormItem>
											<FormLabel>
												计算起始日期 <span className="text-destructive">*</span>
												<span className="text-xs text-muted-foreground">
													运行选股的起始日期，一般参数越大需要越久的日期
												</span>
											</FormLabel>

											<FormControl>
												<DatePicker {...field} disableFutureDates />
											</FormControl>
										</FormItem>
									)}
								/>

								<FormField
									name="message_robot_url"
									control={form.control}
									render={({ field }) => (
										<FormItem>
											<FormLabel>
												消息机器人 URL{" "}
												<span className="text-xs text-muted-foreground">
													机器人配置参考：
												</span>
												<span
													onKeyDown={(e) => {
														if (e.key === "Enter" || e.key === " ") {
															e.preventDefault()
														}
													}}
													onClick={() =>
														openUrl("https://bbs.quantclass.cn/thread/10975")
													}
													className="underline cursor-pointer hover:no-underline text-xs"
												>
													quantclass/10975
												</span>
											</FormLabel>
											<FormControl>
												<Input
													{...field}
													className="w-full"
													placeholder="可以不填..."
												/>
											</FormControl>
											<FormMessage />
										</FormItem>
									)}
								/>
								<FormField
									name="reverse_repo_keep"
									control={form.control}
									render={({ field, formState }) => (
										<FormItem>
											<FormLabel className="!mt-0 flex items-center gap-1 mr-1">
												<span className="font-semibold">逆回购保留金额</span>{" "}
												<span className="text-xs text-muted-foreground">
													如果未了解请不要修改
												</span>{" "}
												<ButtonTooltip
													content={
														<div>
															<p>
																每天尾盘自动买入1天期的逆回购，如果不想全部的钱都买逆回购，可以在这里设置需要保留的金额
															</p>
														</div>
													}
												>
													<CircleHelp
														className="h-4 w-4 text-muted-foreground hover:cursor-pointer"
														onClick={(e) => e.stopPropagation()}
													/>
												</ButtonTooltip>
											</FormLabel>
											<FormControl>
												<Input
													type="number"
													{...field}
													value={field.value || ""} // 确保输入框始终有值
													min={0}
													placeholder="请填写保留金额"
												/>
											</FormControl>
											<FormMessage>
												{formState.errors.reverse_repo_keep?.message}
											</FormMessage>
										</FormItem>
									)}
								/>
								<FormItem className="space-y-2">
									<Button
										type="button"
										size="sm"
										variant="outline"
										className="w-fit text-destructive hover:text-destructive"
										disabled={!user?.isMember}
										onClick={() => setFactorCacheConfirmOpen(true)}
									>
										<Trash2 className="mr-2 size-4" />
										清除因子缓存
									</Button>
								</FormItem>
							</div>
						</fieldset>
					</form>
					{renderFormActions({
						saveLabel: "保存运行配置",
						onSave: handleSave,
						needCiccNotice: isCiccBroker,
					})}
				</TabsContent>
			</Form>
			<Form {...qmtForm}>
				<TabsContent value="qmt" className="mt-4 space-y-4">
					<form
						onSubmit={(e) => e.preventDefault()}
						className="w-full space-y-4 flex flex-col gap-4"
					>
						<fieldset disabled={busy} className="contents">
							<div className="grid grid-cols-2 gap-4 gap-y-6">
								<strong className="col-span-2">
									{linuxSelection
										? "券商特邀 · 本地选股"
										: invited
											? "券商特邀 · 大 QMT"
											: "默认模式 · 手动配置"}
								</strong>
								{!linuxSelection && (
									<FormField
										name="qmt_path"
										control={qmtForm.control}
										render={({ field }) => (
											<FormItem>
												<FormLabel className="flex items-center gap-2 flex-wrap">
													<span>QMT 安装路径</span>
													<span className="text-destructive">*</span>
													<Badge className="font-semibold">
														{invited ? "券商大 QMT" : "终端安装目录"}
													</Badge>
												</FormLabel>
												<div className="flex w-full gap-2">
													<FormControl className="flex-grow">
														<Input
															{...field}
															readOnly
															disabled={!user?.isMember}
															onClick={() => handleFolderSelect.run("qmt_path")}
															placeholder="请填写 qmt 安装路径..."
														/>
													</FormControl>
													<Button
														size="sm"
														variant="outline"
														disabled={!user?.isMember}
														onClick={(e) => {
															e.preventDefault()
															handleFolderSelect.run("qmt_path")
														}}
													>
														<Folder className="mr-2 h-4 w-4" />
														<span>选择文件夹</span>
													</Button>
												</div>
												<FormMessage />
											</FormItem>
										)}
									/>
								)}

								<FormField
									name="account_id"
									control={qmtForm.control}
									render={({ field }) => (
										<FormItem>
											<FormLabel>
												QMT 账户号 <span className="text-destructive">*</span>{" "}
												<span className="text-xs text-muted-foreground">
													QMT账号，不清楚可以询问客户经理
												</span>
											</FormLabel>
											<FormControl>
												<Input
													{...field}
													disabled={!user?.isMember}
													className="w-full"
													placeholder="请填写 qmt 账户号..."
												/>
											</FormControl>
											<FormMessage />
										</FormItem>
									)}
								/>

								{!invited && (
									<FormField
										name="exported_dir"
										control={qmtForm.control}
										render={({ field }) => (
											<FormItem className="col-span-2">
												<FormLabel>QMT 导出目录 *</FormLabel>
												<div className="flex gap-2">
													<FormControl>
														<Input
															{...field}
															readOnly
															placeholder="请选择 QMT 导出目录"
															disabled={!user?.isMember}
															onClick={() =>
																handleFolderSelect.run("exported_dir")
															}
														/>
													</FormControl>
													<Button
														type="button"
														variant="outline"
														disabled={!user?.isMember}
														onClick={() =>
															handleFolderSelect.run("exported_dir")
														}
													>
														选择文件夹
													</Button>
												</div>
												<FormMessage />
											</FormItem>
										)}
									/>
								)}
								<FormField
									name="qmt_port"
									control={qmtForm.control}
									render={({ field }) => (
										<FormItem className="hidden">
											<FormLabel>
												QMT 端口号 <span className="text-destructive">*</span>
											</FormLabel>
											<FormControl>
												<Input
													{...field}
													disabled
													className="w-full"
													placeholder="请填写 qmt 端口号..."
												/>
											</FormControl>
											<FormMessage />
										</FormItem>
									)}
								/>
							</div>
						</fieldset>
					</form>
					{renderFormActions({
						saveLabel: "保存 QMT 配置",
						onSave: handleSaveQmt,
						needCiccNotice: isQmtCiccBroker,
					})}
				</TabsContent>
			</Form>
			<ClearFactorCacheConfirmDialog
				open={factorCacheConfirmOpen}
				onOpenChange={setFactorCacheConfirmOpen}
				onConfirm={async () => {
					const res = await clearFactorCache()
					if (res.success) {
						if (res.skipped) {
							toast.info("因子缓存目录不存在，无需清理")
						} else {
							toast.success("因子缓存已清除")
						}
						setFactorCacheConfirmOpen(false)
					} else {
						toast.error(res.message ?? "清除因子缓存失败")
					}
				}}
			/>
			<CiccBseNoticeDialog
				open={showCiccNotice}
				onOpenChange={setShowCiccNotice}
				onConfirm={() => setCiccDismissed(true)}
			/>
			<BigQmtConfirmDialog
				open={bigQmtConfirmOpen}
				onOpenChange={setBigQmtConfirmOpen}
				onConfirm={() => {
					switchMode("planA")
					setBigQmtConfirmOpen(false)
				}}
			/>
		</>
		// 		</ScrollArea>
		// 	</CardContent>

		// 	<CardFooter className="flex justify-end gap-2 p-4 pt-0">
		// 		<Button size="sm" onClick={() => handleSave()}>
		// 			保存运行配置
		// 		</Button>
		// 	</CardFooter>
		// </Card>
	)
}
