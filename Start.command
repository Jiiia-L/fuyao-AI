#!/bin/bash
set -euo pipefail
umask 077
cd "$(dirname "$0")"
home="$HOME/Library/Application Support/FuyaoClassroom"
export DATA_DIR="$home/data"
mkdir -p "$DATA_DIR"
failure() {
  echo '启动未完成。请关闭此窗口后重开 Start.command，或直接双击 Offline.html 离线体验。'
  if [ -t 0 ]; then read -r -p '按回车退出' line || true; fi
}
trap failure ERR
is24() {
  [ -x "$1" ] && "$1" -e 'process.exit(process.versions.node.split(".")[0] === "24" ? 0 : 1)' 2>/dev/null
}
case "$(uname -m)" in
  arm64) cpu=arm64 ;;
  x86_64) cpu=x64 ;;
  *) echo '处理器暂不支持，请打开 Offline.html'; exit 1 ;;
esac
node_bin="$home/node24-$cpu"
for candidate in "$node_bin" "$(command -v node || true)" /opt/homebrew/opt/node@24/bin/node /usr/local/opt/node@24/bin/node /opt/homebrew/bin/node /usr/local/bin/node; do
  if is24 "$candidate"; then node_bin="$candidate"; break; fi
done
if ! is24 "$node_bin"; then
  cache="$home/downloads/$cpu"
  mkdir -p "$cache"
  lock="$cache/install.lock"
  if ! mkdir "$lock" 2>/dev/null; then
    if [ -f "$lock/pid" ] && kill -0 "$(cat "$lock/pid")" 2>/dev/null; then
      echo '另一个启动窗口正在安装，请在原窗口查看进度。'
      exit 1
    fi
    rm -f "$lock/pid"
    rmdir "$lock"
    mkdir "$lock"
  fi
  echo "$$" > "$lock/pid"
  cleanup() {
    rm -f "$lock/pid"
    rmdir "$lock" 2>/dev/null || true
  }
  trap cleanup EXIT
  trap 'exit 130' INT TERM HUP
  for old in "$home"/runtime.*/node-v24.*-darwin-"$cpu".tar.gz; do
    [ -s "$old" ] && [ ! -L "$old" ] || continue
    name="$(basename "$old")"
    [[ "$name" =~ ^node-v24\.[0-9]+\.[0-9]+-darwin-(arm64|x64)\.tar\.gz$ ]] || continue
    if [ ! -s "$cache/$name.part" ] && cp "$old" "$cache/$name.part"; then
      echo "已复制旧下载片段，正在检查版本。"
    fi
  done
  cd "$cache"
  get() {
    /usr/bin/curl --proto '=https' --proto-redir '=https' -fSL --connect-timeout 25 --speed-limit 100 --speed-time 90 "$@"
  }
  echo '正在确认 Node.js 24 官方版本和 SHA-256 …'
  base='https://nodejs.org/dist'
  release='latest-v24.x'
  for archive in node-v24.*-darwin-"$cpu".tar.gz.part; do
    if [ -s "$archive" ] && [[ "$archive" =~ ^node-(v24\.[0-9]+\.[0-9]+)-darwin-(arm64|x64)\.tar\.gz\.part$ ]]; then
      release="${BASH_REMATCH[1]}"
      break
    fi
  done
  get --silent --retry 2 --max-time 120 "$base/$release/SHASUMS256.txt" -o checksums
  file="$(awk -v cpu="$cpu" '$2 ~ ("^node-v24[.][0-9]+[.][0-9]+-darwin-" cpu "[.]tar[.]gz$") {print $2;exit}' checksums)"
  test -n "$file"
  sha="$(awk -v f="$file" '$2==f {print $1;exit}' checksums)"
  [[ "$sha" =~ ^[0-9a-fA-F]{64}$ ]]
  version="$(echo "$file" | cut -d- -f2)"
  part="$file.part"
  valid() {
    [ -s "$part" ] && printf '%s  %s\n' "$sha" "$part" | /usr/bin/shasum -a 256 -c - >/dev/null 2>&1
  }
  for attempt in 1 2 3 4 5; do
    if valid; then break; fi
    if [ -s "$part" ]; then
      echo "从已保存的 $(du -h "$part" | awk '{print $1}') 处续传（第 $attempt 次尝试）。"
    else
      echo "开始下载 Node.js $version（第 $attempt 次尝试）。"
    fi
    if get --progress-bar -C - -o "$part" "$base/$version/$file"; then
      if valid; then break; fi
      echo '校验未通过，丢弃损坏的下载并重新获取。'
      rm -f "$part"
    else
      status=$?
      if valid; then break; fi
      case "$status" in
        33|36) echo '服务器不支持本次续传，将重新下载。'; rm -f "$part" ;;
        23) echo '写入失败，请检查磁盘空间。'; break ;;
        *) echo '已保留下载进度。' ;;
      esac
    fi
    if [ "$attempt" -lt 5 ]; then sleep 3; fi
  done
  if ! valid; then failure; exit 1; fi
  echo 'SHA-256 验证通过，正在安装到用户目录 …'
  member="${file%.tar.gz}/bin/node"
  tar -xOzf "$part" "$member" > node.new
  chmod 700 node.new
  is24 "$cache/node.new"
  mv node.new "$node_bin"
  rm -f "$part" checksums
  cleanup
  trap - EXIT INT TERM HUP
  cd - >/dev/null
fi
mode=demo
if [ "${1:-}" = classroom ]; then
  mode=classroom
  if ! "$node_bin" server.mjs --has-teacher; then
    echo '首次开通独立课堂，创建教师账号。请勿使用示例账号的密码。'
    read -r -p '教师账号（3 至 40 位） ' login
    read -r -p '教师显示名 ' teacher
    while true; do
      read -r -s -p '设置密码（10 至 128 位，输入时不显示） ' password
      echo
      read -r -s -p '重复密码 ' repeat
      echo
      if [ "$password" = "$repeat" ] && [ "${#password}" -ge 10 ] && [ "${#password}" -le 128 ]; then break; fi
      echo '长度不符合要求或密码不一致，请重新输入。'
    done
    printf '%s' "$password" | "$node_bin" server.mjs --teacher "$login" "$teacher"
    unset repeat password
  fi
  echo '独立课堂 · 数据仅保存在这台 Mac 上。'
else
  echo '演示课堂 · 本地免密体验，请勿录入真实数据。'
fi
echo '正在启动扶摇课堂，请保留此窗口。按 Control+C 停止。'
"$node_bin" launch.mjs "$mode" 
