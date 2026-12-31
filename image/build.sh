#!/usr/bin/env bash
# Builds a ready-made SD card image: Raspberry Pi OS with Homeboard already installed. Someone writes it to a card,
# plugs the Pi in, and the first thing they see is Homeboard's own welcome screen.
#
#   sudo bash image/build.sh <output folder>      (needs a 64-bit ARM Linux machine; GitHub runs it, see .github/workflows/image.yml)
set -Eeuo pipefail
# Mount things only for this script. Otherwise this machine's own services get a view of the image too and keep it open.
if [ -z "${HOMEBOARD_PRIVATE:-}" ]; then HOMEBOARD_PRIVATE=1 exec unshare --mount --propagation private bash "${BASH_SOURCE[0]}" "$@"; fi
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="$(mkdir -p "$1" && cd "$1" && pwd)"
WORK="$(mktemp -d -p "${WORK_BASE:-/var/tmp}")"
ROOT="$WORK/root"
IMG="$WORK/homeboard.img"
LATEST=https://downloads.raspberrypi.com/raspios_arm64_latest
PI_USER=homeboard
LOOP=""
cleanup() {
  set +e
  umount -R "$ROOT" 2>/dev/null
  [ -n "$LOOP" ] && losetup -d "$LOOP"
  rm -rf --one-file-system "$WORK"
}
trap cleanup EXIT
say() { printf '\n==> %s\n' "$*"; }

say "Raspberry Pi OS (64-bit, with desktop)"
URL="$(curl -fsSLI -o /dev/null -w '%{url_effective}' "$LATEST")"
echo "$URL"
curl -fsSL --retry 3 -o "$WORK/base.img.xz" "$URL"
echo "$(curl -fsSL "$URL.sha256" | awk '{print $1}')  $WORK/base.img.xz" | sha256sum -c -
xz -dc -T0 "$WORK/base.img.xz" >"$IMG"
rm "$WORK/base.img.xz"

say "Room for the extra programs (the Pi grows it to fill the card on its first start)"
truncate -s +1536M "$IMG"
echo ', +' | sfdisk -N 2 "$IMG"
LOOP="$(losetup -Pf --show "$IMG")"
udevadm settle
e2fsck -fy "${LOOP}p2" || [ $? -le 2 ]
resize2fs "${LOOP}p2"
mkdir -p "$ROOT"
mount "${LOOP}p2" "$ROOT"
mount "${LOOP}p1" "$ROOT/boot/firmware"
for d in dev proc sys; do mount --rbind "/$d" "$ROOT/$d"; mount --make-rslave "$ROOT/$d"; done
mount -t tmpfs tmpfs "$ROOT/run"
mv "$ROOT/etc/resolv.conf" "$ROOT/etc/resolv.conf.image" 2>/dev/null || true
cp -L /etc/resolv.conf "$ROOT/etc/resolv.conf"
printf '#!/bin/sh\nexit 101\n' >"$ROOT/usr/sbin/policy-rc.d" # do not start services inside the image
chmod +x "$ROOT/usr/sbin/policy-rc.d"
in_image() { chroot "$ROOT" /usr/bin/env -i HOME=/root PATH=/usr/sbin:/usr/bin:/sbin:/bin LC_ALL=C.UTF-8 DEBIAN_FRONTEND=noninteractive "$@"; }

say "The Pi's own user, name, keyboard and language"
# userconf is what Raspberry Pi Imager uses: it names the first user and switches off the first-start questions.
# SSH stays off and the desktop signs in by itself, so this password is only ever needed for sudo at the Pi itself.
HASH="$(openssl passwd -6 homeboard)"
in_image /usr/lib/userconf-pi/userconf "$PI_USER" "$HASH"
echo homeboard >"$ROOT/etc/hostname"
touch "$ROOT/etc/homeboard-image" # the dashboard then knows which password to show for remote login
echo "machine-id: $(cat "$ROOT/etc/machine-id" 2>/dev/null || echo missing)"; cat "$ROOT"/{etc,usr/lib}/systemd/system-preset/*.preset 2>/dev/null | grep -v '^#' || true
in_image systemctl disable ssh.service || true
in_image systemctl mask userconfig.service # Raspberry Pi OS's own first-start questions
# On its very first start systemd switches services on or off again according to its presets, so say it there too.
mkdir -p "$ROOT/etc/systemd/system-preset"
printf 'disable ssh.service\ndisable ssh.socket\ndisable userconfig.service\n' >"$ROOT/etc/systemd/system-preset/00-homeboard.preset"
sed -i 's/^127\.0\.1\.1.*/127.0.1.1\thomeboard/' "$ROOT/etc/hosts"
[ -d "$ROOT/etc/cloud/cloud.cfg.d" ] && echo 'preserve_hostname: true' >"$ROOT/etc/cloud/cloud.cfg.d/99-homeboard.cfg"
sed -i 's/^XKBLAYOUT=.*/XKBLAYOUT="us"/' "$ROOT/etc/default/keyboard"
sed -i 's/^# *en_US.UTF-8 UTF-8/en_US.UTF-8 UTF-8/' "$ROOT/etc/locale.gen"
in_image locale-gen
in_image update-locale LANG=en_US.UTF-8
# Only a starting point: the phone or computer that finishes the setup tells Homeboard the real time zone.
ln -sf /usr/share/zoneinfo/America/Chicago "$ROOT/etc/localtime"
echo America/Chicago >"$ROOT/etc/timezone"

say "Homeboard"
cp -r "$REPO/homeboard" "$ROOT/home/$PI_USER/homeboard"
rm -rf "$ROOT/home/$PI_USER/homeboard/data" "$ROOT/home/$PI_USER/homeboard/config.json"
in_image chown -R "$PI_USER:$PI_USER" "/home/$PI_USER/homeboard"
echo "$PI_USER ALL=(ALL) NOPASSWD: ALL" >"$ROOT/etc/sudoers.d/zz-build"
in_image apt-get update
in_image sudo -H -u "$PI_USER" HOMEBOARD_IMAGE=1 bash "/home/$PI_USER/homeboard/deploy/install.sh" </dev/null
in_image raspi-config nonint do_boot_behaviour B4 # straight to the desktop, signed in
rm "$ROOT/etc/sudoers.d/zz-build"

say "For the log: how this Raspberry Pi OS starts the desktop and blanks the screen"
grep -n '^autologin\|^user-session\|^autologin-session' "$ROOT/etc/lightdm/lightdm.conf" || true
sed -n '/^do_blanking()/,/^}/p' "$ROOT/usr/bin/raspi-config"
for f in "$ROOT/etc/xdg/labwc/autostart" "$ROOT/home/$PI_USER/.config/labwc/"*; do echo "--- ${f#"$ROOT"}"; cat "$f" || true; done
ls "$ROOT/etc/sudoers.d" "$ROOT/etc/xdg/autostart"

say "Checks"
fail=0
check() { if eval "$2"; then echo "ok: $1"; else echo "FAILED: $1"; fail=1; fi; }
check "starts signed in as $PI_USER" 'grep -q "^autologin-user=$PI_USER" "$ROOT/etc/lightdm/lightdm.conf"'
check "server starts at boot" '[ -L "$ROOT/etc/systemd/system/multi-user.target.wants/homeboard.service" ]'
check "screen opens at login" 'grep -q "deploy/kiosk.sh" "$ROOT/home/$PI_USER/.config/labwc/autostart"'
check "keeps the desktop's own start-up lines (kanshi)" 'grep -q kanshi "$ROOT/home/$PI_USER/.config/labwc/autostart" "$ROOT/etc/xdg/labwc/autostart"'
for r in wifi timezone reboot ssh; do check "permission: $r" '[ -f "$ROOT/etc/sudoers.d/homeboard-$r" ]'; done
for p in node nmcli wlr-randr kanshi wlopm wtype cec-client curl; do check "program: $p" 'in_image which $p >/dev/null'; done
check "browser" 'in_image which chromium chromium-browser >/dev/null || in_image which chromium >/dev/null'
check "Node.js 18 or newer" '[ "$(in_image node -p "process.versions.node.split(\".\")[0]")" -ge 18 ]'
check "files belong to $PI_USER" '[ -z "$(find "$ROOT/home/$PI_USER" -uid 0 -print -quit)" ]'
[ "$fail" = 0 ]

say "Tidy up"
in_image apt-get clean
rm -rf "$ROOT"/var/lib/apt/lists/* "$ROOT/usr/sbin/policy-rc.d" "$ROOT/etc/resolv.conf"
mv "$ROOT/etc/resolv.conf.image" "$ROOT/etc/resolv.conf" 2>/dev/null || true
umount -R "$ROOT/run" "$ROOT/dev" "$ROOT/proc" "$ROOT/sys"

fstrim "$ROOT" || true
umount -R "$ROOT"
sync
udevadm settle
e2fsck -fy "${LOOP}p2" || [ $? -le 1 ]
losetup -d "$LOOP"; LOOP=""

say "A real start, without a network (everything except the picture)"
# From a read-only view of the finished file, so the test can neither change it nor keep it open.
BEFORE="$(sha256sum "$IMG")"
LOOP="$(losetup -rPf --show "$IMG")"
udevadm settle
mount -o ro,noload "${LOOP}p2" "$ROOT"
bash "$REPO/image/boot-test.sh" "$ROOT"
umount "$ROOT"
losetup -d "$LOOP"; LOOP=""
[ "$BEFORE" = "$(sha256sum "$IMG")" ] && echo "ok: the test did not change the image"

say "Packing"
xz -T0 -6 -c "$IMG" >"$OUT/homeboard.img.xz"
(cd "$OUT" && sha256sum homeboard.img.xz >homeboard.img.xz.sha256 && ls -l && cat homeboard.img.xz.sha256)
