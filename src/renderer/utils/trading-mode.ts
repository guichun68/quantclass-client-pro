export type TradingMode = "planA" | "planX"
type Account = {
	qmt_path?: string
	exported_dir?: string
	copy_paste_guard?: boolean
}
type Accounts = Record<string, Account>
const reserved = [
	"main",
	"secondary",
	"tertiary",
	"__proto__",
	"constructor",
	"prototype",
]
export function mainAccount(accounts: Accounts) {
	const account_id =
		Object.keys(accounts).find((key) => !reserved.includes(key)) ?? ""
	const item = accounts[account_id]
	return {
		account_id,
		qmt_path: item?.qmt_path ?? "",
		exported_dir: item?.exported_dir ?? "",
	}
}

export function updateMain(
	accounts: Accounts,
	values: ReturnType<typeof mainAccount>,
) {
	const id = values.account_id.trim()
	if (!id || reserved.includes(id)) throw new Error("账户号无效")
	const next = { ...accounts }
	delete next[mainAccount(accounts).account_id]
	return {
		...next,
		[id]: {
			qmt_path: values.qmt_path.trim(),
			exported_dir: values.exported_dir.trim(),
			copy_paste_guard: accounts[id]?.copy_paste_guard === true,
		},
	}
}
