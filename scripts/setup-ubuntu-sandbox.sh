#!/usr/bin/env bash
# Run as the desktop user. Only the verified Chromium helper is installed by root.
set -euo pipefail
if [[ $(uname -s) != Linux || $(uname -m) != x86_64 || $EUID == 0 ]]; then
  echo '请使用 Ubuntu x86_64 的普通桌面用户运行此命令，不要用 sudo 启动 pnpm。' >&2
  exit 1
fi
cd -- "$(dirname -- "$0")/.."
version=$(node -p "require('electron/package.json').version")
if [[ "$version" != 39.2.7 ]]; then
  echo "当前 Electron 为 $version，此脚本仅适用于已核验的 39.2.7。" >&2
  exit 1
fi
dist=$(node -p "require('node:path').dirname(require('electron'))")
helper="$dist/chrome-sandbox"
# Extracted from electron-v39.2.7-linux-x64.zip after matching the npm package checksum.
expected=b80ae15c6479c7feaba09d0be5baa7dc5e9f6c4a8318ad810ab2403bd19c1556
if [[ ! -f "$helper" || $(sha256sum -- "$helper" | cut -d ' ' -f 1) != "$expected" ]]; then
  echo '沙箱文件缺失或校验失败，请先检查 Electron 依赖。未修改权限。' >&2
  exit 1
fi
target=/usr/local/lib/quantclass-electron-39.2.7/chrome-sandbox
if [[ $(stat -Lc '%u:%g:%a' "$helper") != 0:0:4755 ]] || [[ $(readlink -f "$helper") != "$target" && $(findmnt -n -o OPTIONS -T "$(readlink -f "$helper")") == *nosuid* ]]; then
  echo "将安装校验过的沙箱组件到 $target，需要 sudo。"
  # Recheck the bytes received on stdin before granting any privileges.
  sudo /usr/bin/python3 -I -c '
import hashlib, os, sys, tempfile
data = sys.stdin.buffer.read(15329)
if hashlib.sha256(data).hexdigest() != "b80ae15c6479c7feaba09d0be5baa7dc5e9f6c4a8318ad810ab2403bd19c1556":
    raise SystemExit("Electron sandbox checksum mismatch")
directory = "/usr/local/lib/quantclass-electron-39.2.7"
os.makedirs(directory, mode=0o755, exist_ok=True)
for parent in ("/usr/local", "/usr/local/lib", directory):
    st = os.lstat(parent)
    if not os.path.isdir(parent) or os.path.islink(parent) or st.st_uid or st.st_mode & 0o022:
        raise SystemExit("Expected a root-managed directory: " + parent)
with tempfile.NamedTemporaryFile(dir=directory, delete=False) as f:
    f.write(data)
    f.flush()
    os.fchown(f.fileno(), 0, 0)
    os.fchmod(f.fileno(), 0o4755)
os.replace(f.name, directory + "/chrome-sandbox")
' < "$helper"
  ln -sfnT -- "$target" "$helper"
fi
if [[ $(stat -Lc '%u:%g:%a' "$helper") != 0:0:4755 || ! -x "$helper" ]]; then
  echo '沙箱权限校验失败。' >&2
  exit 1
fi
if findmnt -n -o OPTIONS -T "$(readlink -f "$helper")" | grep -Eq '(^|,)(nosuid|noexec)(,|$)'; then
  echo '沙箱所在文件系统限制了 SUID 或执行权限，请检查挂载配置。' >&2
  exit 1
fi
echo 'Electron 沙箱权限已就绪，请用普通用户运行 pnpm dev。'
