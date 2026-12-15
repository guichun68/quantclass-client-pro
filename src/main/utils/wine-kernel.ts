import { execFile } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { promisify } from "node:util"

const runFile = promisify(execFile)

// Wine 内的 Windows PID 不能用宿主机 kill -0 判断。跟踪本进程启动的实例。
type WineKernel = "fuel" | "fusion"
const running = new Map<number, WineKernel>()
export function trackWineKernel(kernel: WineKernel, pid: number) {
	running.set(pid, kernel)
	return () => running.delete(pid)
}
export function wineKernelRunning(kernel: WineKernel) {
	return Array.from(running.values()).includes(kernel)
}

export function usesWine(kernel: string): kernel is WineKernel {
	return (
		process.platform === "linux" && (kernel === "fuel" || kernel === "fusion")
	)
}

// 旧版本的同名 yml 也可能对应 macOS 包，必须同时检查 Windows onedir 内容。
export async function hasWindowsKernel(exe: string) {
	const internal = path.join(path.dirname(exe), "_internal")
	try {
		const dlls = await fs.promises.readdir(internal)
		if (!dlls.some((name) => /^python3\d+\.dll$/i.test(name))) return false
		const file = await fs.promises.open(exe, "r")
		try {
			const header = Buffer.alloc(64)
			if (
				(await file.read(header, 0, 64, 0)).bytesRead !== 64 ||
				header.readUInt16LE(0) !== 0x5a4d
			)
				return false
			const signature = Buffer.alloc(6)
			await file.read(signature, 0, 6, header.readUInt32LE(60))
			return (
				signature.readUInt32LE(0) === 0x4550 &&
				signature.readUInt16LE(4) === 0x8664
			)
		} finally {
			await file.close()
		}
	} catch (error) {
		if (
			["ENOENT", "ENOTDIR"].includes(
				(error as NodeJS.ErrnoException).code ?? "",
			)
		)
			return false
		throw error
	}
}

export async function installWineKernel(
	kernel: WineKernel,
	code: string,
	extract: (dir: string) => void,
) {
	const prefix = "." + kernel + "-stage-"
	const stage = await fs.promises.mkdtemp(path.join(code, prefix))
	const target = path.join(code, kernel)
	const candidate = path.join(stage, kernel)
	const backup = path.join(
		code,
		"." + kernel + "-backup-" + path.basename(stage).slice(prefix.length),
	)
	try {
		extract(stage)
		if (!(await hasWindowsKernel(path.join(candidate, kernel + ".exe")))) {
			throw new Error(kernel + " 包不完整或不是 Windows x64 版，已保留原目录")
		}
		if (wineKernelRunning(kernel))
			throw new Error(kernel + " 正在运行，请稍后更新")
		const previous = fs.existsSync(target)
		if (previous) await fs.promises.rename(target, backup)
		try {
			await fs.promises.rename(candidate, target)
		} catch (error) {
			if (previous) await fs.promises.rename(backup, target)
			throw error
		}
		return previous ? backup : undefined
	} finally {
		await fs.promises.rm(stage, { recursive: true, force: true })
	}
}

export function checkWineRuntime() {
	if (process.arch !== "x64")
		throw new Error("此版本 Wine 适配仅支持 Linux x86_64")
	for (const tool of ["wine", "winepath"]) {
		if (
			!["/usr/bin", ...(process.env.PATH ?? "").split(":")].some((dir) => {
				if (!path.isAbsolute(dir)) return false
				try {
					fs.accessSync(path.join(dir, tool), fs.constants.X_OK)
					return true
				} catch {
					return false
				}
			})
		)
			throw new Error("未找到 " + tool + "，请检查 Wine 安装")
	}
}

export async function kernelCommand(
	kernel: string,
	exe: string,
	args: string[],
	env: NodeJS.ProcessEnv,
) {
	if (!usesWine(kernel)) return { command: exe, args, options: { env } }
	checkWineRuntime()
	const wine = fs.existsSync("/usr/bin/wine") ? "/usr/bin/wine" : "wine"
	const winepath = fs.existsSync("/usr/bin/winepath")
		? "/usr/bin/winepath"
		: "winepath"
	const keys = [
		"FUEL_CODE_PATH",
		"FUEL_CLIENT_CONFIG_PATH",
		"FUEL_PRO_TRADING_PATH",
		"ROCKET_STR_INFO_PATH",
		"FUEL_TEMP_FILE_PATH",
	].filter((key) => env[key] && path.isAbsolute(env[key]!))
	const paths = keys.map((key) => env[key]!)
	if (!paths.length) throw new Error("未提供内核数据路径")
	// 让配置文件内的 /home/... 路径也从 Wine 映射的 Unix 根目录解析。
	const options = { env: { ...env }, cwd: "/" }
	try {
		const { stdout } = await runFile(winepath, ["-w", ...paths], {
			timeout: 30000,
			cwd: "/",
		})
		const converted = stdout.replace(/\r?\n$/, "").split(/\r?\n/)
		if (
			converted.length !== paths.length ||
			converted.some((p) => !(path.win32.isAbsolute(p) && /^[A-Za-z]:/.test(p)))
		)
			throw new Error("invalid path")
		keys.forEach((key, i) => {
			options.env[key] = converted[i]
		})
		options.env.PYTHONPATH = options.env.FUEL_CODE_PATH
	} catch {
		throw new Error(
			"Wine 路径转换失败，请用当前桌面用户检查 winepath -w /home/ubuntu 和 Wine 初始化状态",
		)
	}
	return { command: wine, args: [exe, ...args], options }
}
