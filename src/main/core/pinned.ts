import { createHash } from "node:crypto"
import fs from "node:fs/promises"
import path from "node:path"
import pins from "../../../kernel-versions.json"
import type { AppVersions } from "@/shared/types/version"

export const managed = (k: string): k is keyof typeof pins =>
	(process.platform === "linux" || process.platform === "win32") &&
	(k === "fuel" || k === "fusion")

export function catalog(base: AppVersions) {
	const result = {
		...base,
		latest: { ...base.latest },
		downloads: { ...base.downloads },
	}
	for (const k of ["fuel", "fusion"] as const) {
		if (!managed(k)) continue
		result[k] = pins[k].map((item, i) => ({
			...item,
			description: i ? "手动回退版本" : "项目锁定版本",
			download:
				base[k]?.find((v) => v.version === item.version)?.download ||
				`https://cdnservice.quantclass.cn/client/${item.version}/${k}.zip`,
		}))
		result.latest[k] = result[k][0].version
		result.downloads[k] = result[k][0].download
	}
	return result
}

export async function verifyTree(root: string, expected: string) {
	const files: string[] = []
	async function collect(dir: string) {
		for (const entry of await fs.readdir(path.join(root, dir), {
			withFileTypes: true,
		})) {
			const rel = path.posix.join(dir, entry.name)
			if (entry.isDirectory()) await collect(rel)
			else if (entry.isFile()) files.push(rel)
			else throw new Error("内核目录含非常规文件")
		}
	}
	await collect("")
	const hash = createHash("sha256")
	for (const rel of files.sort()) {
		const digest = createHash("sha256")
			.update(await fs.readFile(path.join(root, rel)))
			.digest("hex")
		hash.update(rel + "\0" + digest + "\n")
	}
	if (hash.digest("hex") !== expected)
		throw new Error("内核完整性校验失败，已取消安装")
}

// 解压、校验、备份和切换都在同一文件系统完成。
export async function installPinned(
	code: string,
	k: keyof typeof pins,
	version: string,
	extract: (dir: string) => void,
) {
	const pin = pins[k].find((p) => p.version === version)
	if (!pin) throw new Error("版本未列入项目清单")
	const stage = await fs.mkdtemp(path.join(code, ".install-"))
	const backup = await fs.mkdtemp(path.join(code, ".backup-" + k + "-"))
	const moves: [string, string][] = []
	async function move(from: string, to: string) {
		await fs.rename(from, to)
		moves.push([to, from])
	}
	try {
		extract(stage)
		await verifyTree(path.join(stage, k), pin.sha256)
		const marker = version + ".yml"
		await fs.writeFile(path.join(stage, marker), version, { flag: "wx" })
		for (const name of await fs.readdir(code)) {
			if (name === k || (name.startsWith(k + "_") && name.endsWith(".yml")))
				await move(path.join(code, name), path.join(backup, name))
		}
		await move(path.join(stage, k), path.join(code, k))
		await move(path.join(stage, marker), path.join(code, marker))
		return backup
	} catch (e) {
		for (const [from, to] of moves.reverse()) await fs.rename(from, to)
		throw e
	} finally {
		await fs.rm(stage, { recursive: true, force: true })
		await fs.rmdir(backup).catch(() => {})
	}
}
export default pins
