#!/bin/bash
# The builder as an Unraid app (docs/t3/builder.md): build the image, write the Docker tab's template and create the
# container the way its Apply does. Run as root from a copy of AskerDo. A rerun is an update and keeps the key.
#   bash integration/t3/builder/unraid.sh [tag]
set -euo pipefail
cd "$(dirname "$0")/../../.."

NAME=AskerDo-window-builder
IMAGE="askerdo-window-builder:${1:-$(date +%Y%m%d-%H%M%S)}"
PORT="${BUILDER_PORT:-17490}"
DATA="${BUILDER_DATA_DIR:-/mnt/cache/appdata/askerdo-window-builder}"
TPL="/boot/config/plugins/dockerMan/templates-user/my-$NAME.xml"

mkdir -p "$DATA/askerdo" "$DATA/out" "$DATA/work"
# the builds run as this account, which nobody on the server has, and the key's folder is not theirs
chown -R 17490:17490 "$DATA/work"
# Unraid makes folders anyone can write, and then a build could swap the key's folder or the source
chmod 755 "$DATA" "$DATA/askerdo" "$DATA/out" "$DATA/work"
docker build -f integration/t3/builder/Dockerfile -t "$IMAGE" integration/t3/builder

cat > "$TPL" <<XML
<?xml version="1.0"?>
<Container version="2">
  <Name>$NAME</Name>
  <Repository>$IMAGE</Repository>
  <Registry>http://localhost/</Registry>
  <Network>bridge</Network>
  <MyIP/>
  <Shell>bash</Shell>
  <Privileged>false</Privileged>
  <Overview>Makes AskerDo's window for each new T3 Nightly and offers it to your PCs, so none of them has to build it. The image is built on this server by integration/t3/builder/unraid.sh, so the update check reads not available.</Overview>
  <Category>Productivity: Tools:</Category>
  <WebUI/>
  <ExtraParams>--init --restart unless-stopped --memory 12g --cpus 8 --cap-drop ALL --cap-add SETUID --cap-add SETGID --cap-add KILL --security-opt no-new-privileges</ExtraParams>
  <Config Name="Port" Target="17490" Default="17490" Mode="tcp" Description="Where your PCs take the finished windows." Type="Port" Display="always" Required="true" Mask="false">$PORT</Config>
  <Config Name="Data" Target="/data" Default="$DATA" Mode="rw" Description="The finished windows, the builder's key and what a build uses again." Type="Path" Display="always" Required="true" Mask="false">$DATA</Config>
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
echo "$NAME runs $IMAGE on port $PORT"
