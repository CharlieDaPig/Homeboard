#!/usr/bin/env bash
# Starts the finished image in a container with no network and checks what a brand new Homeboard answers. Works on a
# throw-away layer, so the image stays as if it was never started. There is no monitor here: the picture, Wi-Fi and
# HDMI-CEC can only be checked on a real Pi.
set -Eeuo pipefail
IMAGE_ROOT="$1"
T="$(mktemp -d -p "${WORK_BASE:-/var/tmp}")"
NAME=homeboard-test
PID=""
# The image can only be closed once the container has really stopped and its layer is unmounted.
cleanup() {
  local code=$?
  set +e
  machinectl terminate "$NAME" 2>/dev/null
  [ -n "$PID" ] && timeout 60 tail --pid="$PID" -f /dev/null
  for _ in $(seq 30); do mountpoint -q "$T/m" || break; umount "$T/m" 2>/dev/null || sleep 1; done
  if mountpoint -q "$T/m"; then echo "FAILED: the test copy could not be closed"; exit 1; fi
  rm -rf --one-file-system "$T"
  exit "$code"
}
trap cleanup EXIT
mkdir -p "$T/up" "$T/work" "$T/m"
mount -t overlay overlay -o "lowerdir=$IMAGE_ROOT,upperdir=$T/up,workdir=$T/work" "$T/m"
: >"$T/m/etc/fstab" # the card's partitions do not exist here
systemd-nspawn -q -b -D "$T/m" -M "$NAME" --private-network >"$T/console.log" 2>&1 &
PID=$!
inside() { nsenter -t "$(machinectl show "$NAME" -p Leader --value)" -m -u -i -n -p -- "$@"; }
up=0
for _ in $(seq 60); do
  if inside curl -sf http://localhost:3000/api/setup >"$T/setup.json" 2>/dev/null; then up=1; break; fi
  sleep 2
done
if [ "$up" = 0 ]; then tail -40 "$T/console.log"; inside journalctl -u homeboard -n 40 --no-pager || true; echo "FAILED: the server did not answer"; exit 1; fi
cat "$T/setup.json"; echo
fail=0
check() { if eval "$2"; then echo "ok: $1"; else echo "FAILED: $1"; fail=1; fi; }
check "asks to be set up, knows it is offline" 'grep -q "\"pending\":true,\"online\":false,\"local\":true" "$T/setup.json"'
check "shows homeboard.local without a port" 'grep -q "\"name\":\"homeboard.local\"" "$T/setup.json"'
check "homeboard.local leads to the dashboard" '[ "$(inside curl -s -o /dev/null -w "%{redirect_url}" -H "Host: homeboard.local" http://localhost/)" = "http://homeboard.local:3000/admin/" ]'
check "may set up the Wi-Fi" 'inside runuser -u homeboard -- sudo -n -l /usr/bin/nmcli radio wifi on >/dev/null'
check "may set the Wi-Fi country" 'inside runuser -u homeboard -- sudo -n -l /usr/bin/raspi-config nonint do_wifi_country US >/dev/null'
check "may set the time zone" 'inside runuser -u homeboard -- sudo -n -l /usr/bin/timedatectl set-timezone Europe/Paris >/dev/null'
if [ "$(inside systemctl is-active ssh)" = active ]; then # say who switched it on
  inside systemctl status ssh --no-pager -n 0 || true
  inside find /etc/systemd/system -name '*ssh*' -exec ls -l {} + || true
  inside journalctl -b --no-pager | grep -iE 'ssh|preset|first boot|cloud-init' | head -40 || true
fi
check "remote login starts off" '[ "$(inside systemctl is-active ssh)" != active ]'
ssh_to() { inside curl -s -X PUT -H "x-requested-with: homeboard" -d "{\"on\":$1}" http://localhost:3000/admin/api/ssh; }
check "the dashboard turns remote login on" 'ssh_to true | grep -q "\"on\":true"'
check "the dashboard turns remote login off" 'ssh_to false | grep -q "\"on\":false"'
check "network programs are running" 'inside systemctl is-active NetworkManager avahi-daemon'
check "no first-start questions from Raspberry Pi OS" '! inside systemctl is-enabled userconfig 2>/dev/null | grep -qx enabled && [ "$(inside systemctl is-active userconfig)" != active ]'
check "still signs in as homeboard after the first start" 'inside grep -q "^autologin-user=homeboard" /etc/lightdm/lightdm.conf && [ "$(inside id -u homeboard)" = 1000 ]'
check "still called homeboard after the first start" '[ "$(inside hostname)" = homeboard ]'
inside systemctl --failed --no-pager || true
[ "$fail" = 0 ]
