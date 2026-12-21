# Run on a disposable CI host as its ordinary desktop user, after installing the package.
set -eu
test "$(id -u)" != 0
profile="$(mktemp -d)"
if [ "$(uname -s)" = Darwin ]; then
  # Count ordinary visible windows owned by the launched PID. No title or screenshot access.
  cat > "$profile/window.swift" <<'SWIFT'
import CoreGraphics
import Foundation
let match = Int(CommandLine.arguments[1])!
let entries = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
let shown = entries.contains { ($0[kCGWindowOwnerPID as String] as? Int) == match && ($0[kCGWindowLayer as String] as? Int) == 0 }
exit(shown ? 0 : 1)
SWIFT
  swiftc "$profile/window.swift" -o "$profile/window"
fi
"$1" --user-data-dir="$profile/profile" >"$profile/native.log" 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true' EXIT
for _ in $(seq 1 45); do
  kill -0 "$pid" 2>/dev/null || { echo "The installed application exited without opening a window."; exit 1; }
  if [ "$(uname -s)" = Darwin ]; then
    if "$profile/window" "$pid"; then exit 0; fi
  elif window="$(xdotool search --onlyvisible --pid "$pid" 2>/dev/null | head -n 1)" && [ -n "$window" ]; then
    # The window must carry an icon, or the taskbar shows a blank or generic one.
    if xprop -id "$window" _NET_WM_ICON | grep -q 'Icon ('; then exit 0; fi
    echo "The window opened without an icon."; exit 1
  fi
  sleep 1
done
echo "No visible window from the installed app within 45 seconds."
exit 1
