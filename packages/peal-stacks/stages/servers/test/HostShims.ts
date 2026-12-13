/**
 * Stand-ins for the host test (`Host.test.ts`), which runs the
 * configuration's script in an Ubuntu 24.04 container: dash, coreutils and
 * the real `useradd`, `passwd`, `install` and `cmp`, with these first on
 * its `PATH` for what a container cannot do or must not reach (systemd,
 * apt and dpkg, the network, sshd, ufw, swap, the clock's zone, Docker).
 * Each keeps its state in files under `/var/lib/fake`, so a second run
 * sees what the first one did.
 */
export const hostShims = {
  // Root already: `sudo -n <command>` runs the command.
  sudo: `#!/bin/sh
[ "$1" = -n ] && shift
exec "$@"
`,
  systemctl: `#!/bin/sh
f=/var/lib/fake
mkdir -p $f/enabled $f/active $f/masked $f/units $f/restarted
quiet=false
case "$1" in
  is-enabled|is-active) verb=$1; shift; [ "$1" = --quiet ] && { quiet=true; shift; }; unit=$1
    if [ $verb = is-active ]; then [ -e $f/active/$unit ]; exit $?; fi
    if [ -e $f/masked/$unit ]; then state=masked; elif [ -e $f/enabled/$unit ]; then state=enabled; else state=disabled; fi
    $quiet || echo $state
    [ $state = enabled ]; exit $?;;
  enable) shift; now=false; [ "$1" = --now ] && { now=true; shift; }
    touch $f/enabled/$1; $now && touch $f/active/$1; exit 0;;
  disable) shift; [ "$1" = --now ] && shift; rm -f $f/enabled/$1 $f/active/$1; exit 0;;
  mask) shift; [ "$1" = --now ] && shift; touch $f/masked/$1; rm -f $f/enabled/$1 $f/active/$1; exit 0;;
  list-unit-files) shift; [ "$1" = --no-legend ] && shift; [ -e $f/units/$1 ] && echo "$1 enabled enabled"; exit 0;;
  restart|try-reload-or-restart) unit=$2; touch $f/restarted/$unit
    if [ "$unit" = docker.service ]; then sha256sum /etc/docker/daemon.json > $f/docker-applied; touch $f/active/docker.service; fi
    exit 0;;
  daemon-reload) exit 0;;
esac
echo "systemctl stand-in: $*" >&2; exit 3
`,
  // Runs the transient unit's command at once, as its timer would.
  "systemd-run": `#!/bin/sh
for a; do before=$last; last=$a; done
touch /var/lib/fake/scheduled
exec "$before" "$last"
`,
  hostname: `#!/bin/sh
cat /var/lib/fake/hostname 2>/dev/null || echo container
`,
  hostnamectl: `#!/bin/sh
mkdir -p /var/lib/fake; [ "$1" = set-hostname ] && echo "$2" > /var/lib/fake/hostname
`,
  timedatectl: `#!/bin/sh
mkdir -p /usr/share/zoneinfo/Etc && touch /usr/share/zoneinfo/Etc/UTC && ln -sf /usr/share/zoneinfo/Etc/UTC /etc/localtime
`,
  // dpkg-query -W -f='\${Status}' NAME, or -f='\${Version}' NAME.
  "dpkg-query": `#!/bin/sh
format=$2; name=$3
[ -e "/var/lib/fake/pkg/$name" ] || exit 1
case "$format" in *Status*) printf 'install ok installed';; *Version*) cat "/var/lib/fake/pkg/$name";; esac
`,
  "apt-get": `#!/bin/sh
f=/var/lib/fake/pkg; mkdir -p $f
verb=""
for a; do
  case "$a" in
    update|install|purge) verb=$a;;
    -*) ;;
    *) case $verb in
         install) name=\${a%%=*}; version=\${a#*=}; [ "$version" = "$a" ] && version=1; printf '%s' "$version" > "$f/$name"
           if [ "$name" = docker-ce ]; then printf '#!/bin/sh\\n' > /usr/local/bin/dockerd; chmod +x /usr/local/bin/dockerd; groupadd -f docker; fi;;
         purge) rm -f "$f/$a";;
       esac;;
  esac
done
exit 0
`,
  // The signing key the test pins: synthetic.
  curl: `#!/bin/sh
while [ $# -gt 0 ]; do [ "$1" = -o ] && out=$2; shift; done
printf 'synthetic docker signing key\\n' > "$out"
`,
  // Knows every keyword, unless the test makes it an sshd older than 9.8, without the penalties.
  sshd: `#!/bin/sh
case "$*" in *PerSourcePenalty*) [ ! -e /var/lib/fake/sshd-without-penalties ] || exit 255;; esac
exit 0
`,
  visudo: "#!/bin/sh\nexit 0\n",
  mkswap: "#!/bin/sh\nexit 0\n",
  sysctl: "#!/bin/sh\nexit 0\n",
  swapon: `#!/bin/sh
f=/var/lib/fake/swaps; touch $f
if [ "$1" = --show=NAME ]; then cat $f; else echo "$1" >> $f; fi
`,
  fallocate: `#!/bin/sh
for a; do last=$a; done; touch "$last"
`,
  ufw: `#!/bin/sh
f=/var/lib/fake/ufw; mkdir -p $f
case "$1 $2" in
  "status verbose") if [ -e $f/enabled ]; then echo "Status: active"; else echo "Status: inactive"; fi
    echo "Default: $(cat $f/in 2>/dev/null || echo allow) (incoming), $(cat $f/out 2>/dev/null || echo allow) (outgoing), disabled (routed)";;
  "status ") [ -e $f/rule22 ] && echo "22/tcp                     LIMIT       Anywhere"; true;;
  "default deny") echo deny > $f/in;;
  "default allow") echo allow > $f/out;;
  "--force delete") rm -f $f/rule22;;
  "--force enable") touch $f/enabled;;
  *) echo "ufw stand-in: $*" >&2; exit 3;;
esac
`,
  // What the engine runs with since its last restart.
  docker: `#!/bin/sh
if [ "$1" = info ]; then
  if sha256sum /etc/docker/daemon.json 2>/dev/null | cmp -s - /var/lib/fake/docker-applied; then echo "local false"; else echo "json-file true"; fi
  exit 0
fi
echo "docker stand-in: $*" >&2; exit 3
`,
} as const satisfies Readonly<Record<string, string>>;
