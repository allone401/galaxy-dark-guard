#!/bin/bash
# Galaxy Dark Guard — Mac에서 더블클릭으로 켜기
# GitHub 연결(처음 한 번)을 확인한 뒤 브라우저가 자동으로 열려요. 이 창을 닫으면 꺼져요.

cd "$(dirname "$0")" || exit 1

pause_and_exit() {
  echo
  read -r -p "창을 닫으려면 Enter 를 누르세요 "
  exit "$1"
}

# 더블클릭으로 연 창은 PATH 가 짧을 수 있어서, Node 를 흔히 까는 곳을 한 번 더 찾아본다
if ! command -v node >/dev/null 2>&1; then
  export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.volta/bin:$PATH"
  # shellcheck disable=SC1091
  [ -s "$HOME/.nvm/nvm.sh" ] && . "$HOME/.nvm/nvm.sh" >/dev/null 2>&1
fi

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js 가 설치되어 있지 않아요."
  echo "열리는 페이지에서 LTS 버전을 설치한 뒤, 이 파일을 다시 더블클릭해 주세요."
  open "https://nodejs.org/ko"
  pause_and_exit 1
fi

major="$(node -p 'process.versions.node.split(".")[0]')"
if [ "$major" -lt 20 ]; then
  echo "Node.js $(node -v) 이 설치되어 있어요. 20 이상이 필요해요."
  echo "열리는 페이지에서 LTS 버전을 설치한 뒤, 이 파일을 다시 더블클릭해 주세요."
  open "https://nodejs.org/ko"
  pause_and_exit 1
fi

echo "Galaxy Dark Guard 를 켜요."
echo
node scripts/dev.mjs --open --setup
pause_and_exit $?
