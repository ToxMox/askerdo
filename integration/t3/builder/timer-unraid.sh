#!/bin/bash
# The timer as an Unraid app (docs/t3/builder.md). Run as root from a copy of AskerDo. A rerun is an update and keeps the key.
#   bash integration/t3/builder/timer-unraid.sh <owner/repository>
set -euo pipefail
cd "$(dirname "$0")/../../.."

NAME=AskerDo-T3-timer
REPO="${1:?the repository, as owner/name}"
DATA="${TIMER_DATA_DIR:-/mnt/cache/appdata/askerdo-t3-timer}"
TPL="/boot/config/plugins/dockerMan/templates-user/my-$NAME.xml"
[ -s "$DATA/key" ] || { echo "Put the GitHub key in $DATA/key first."; exit 1; }

mkdir -p "$DATA/app"
cp integration/t3/builder/{timer,builder,github,window}.mjs "$DATA/app/"
# an account nobody on the server has, and only it may read the key
chown -R 17490:17490 "$DATA"
chmod 700 "$DATA"
chmod 600 "$DATA/key"

cat > "$TPL" <<XML
<?xml version="1.0"?>
<Container version="2">
  <Name>$NAME</Name>
  <Repository>node:26.14.0-bookworm-slim</Repository>
  <Network>bridge</Network>
  <MyIP/>
  <Shell>bash</Shell>
  <Privileged>false</Privileged>
  <Overview>Looks every 2 minutes for a new T3 Nightly and starts the job on GitHub that makes AskerDo's window for it. It builds nothing here and opens no port.</Overview>
  <Category>Productivity: Tools:</Category>
  <WebUI/>
  <PostArgs>node /timer/app/timer.mjs</PostArgs>
  <ExtraParams>--init --restart unless-stopped --memory 256m --cpus 1 --user 17490:17490 --read-only --cap-drop ALL --security-opt no-new-privileges</ExtraParams>
  <Config Name="Data" Target="/timer" Default="$DATA" Mode="ro" Description="The timer and its GitHub key." Type="Path" Display="always" Required="true" Mask="false">$DATA</Config>
  <Config Name="Repository" Target="REPO" Default="$REPO" Mode="" Description="Whose job it starts." Type="Variable" Display="always" Required="true" Mask="false">$REPO</Config>
  <Config Name="Key file" Target="KEY_FILE" Default="/timer/key" Mode="" Description="The file with the GitHub key." Type="Variable" Display="advanced" Required="true" Mask="false">/timer/key</Config>
</Container>
XML

CMD="$(php server/unraid/command.php "$TPL")"
if docker container inspect "$NAME" >/dev/null 2>&1; then
  docker stop -t 10 "$NAME" >/dev/null 2>&1 || true
  docker rm "$NAME" >/dev/null
fi
eval "$CMD"
docker start "$NAME" >/dev/null
AUTO=/var/lib/docker/unraid-autostart
grep -qx "$NAME\( .*\)\?" "$AUTO" 2>/dev/null || echo "$NAME" >> "$AUTO"
echo "$NAME watches for $REPO"
