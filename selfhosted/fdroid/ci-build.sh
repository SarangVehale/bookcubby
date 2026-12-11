#!/usr/bin/env bash
# Run recipe.yml the way fdroiddata's CI does. Meant for the F-Droid
# buildserver container (see .github/workflows/fdroid-check.yml): it installs
# packages and changes the machine it runs on.
set -euo pipefail
commit=${1:?usage: ci-build.sh <full commit hash>}
app=io.github.sarangvehale.bookcubby
version=12020
here=$(cd "$(dirname "$0")" && pwd)
home=/home/vagrant
export ANDROID_HOME=/opt/android-sdk

source /etc/profile.d/bsenv.sh
apt-get update
apt-get install -y sudo openjdk-21-jdk-headless
update-alternatives --set java /usr/lib/jvm/java-21-openjdk-amd64/bin/java
sdkmanager "platform-tools" "build-tools;31.0.0" >/dev/null

fdroidserver=${fdroidserver:-/opt/fdroidserver}
[ -d "$fdroidserver" ] || git clone -q --depth 1 https://gitlab.com/fdroid/fdroidserver.git "$fdroidserver"
git -C "$home/gradlew-fdroid" pull -q || true

mkdir -p "$home/metadata" "$home/logs" "$home/tmp" "$home/unsigned" "$home/.android" \
  "$home/.gradle" "$home/build" "$home/srclibs"
sed "s/@COMMIT@/$commit/g" "$here/recipe.yml" >"$home/metadata/$app.yml"
chown -R vagrant "$home" "$ANDROID_HOME"

cd "$home"
sudo --preserve-env --user vagrant env \
  PATH="$fdroidserver:$(sudo --user vagrant -i printenv PATH)" \
  PYTHONPATH="$fdroidserver:$fdroidserver/examples" PYTHONUNBUFFERED=true HOME="$home" \
  fdroid build --verbose --test --refresh-scanner --on-server --no-tarball "$app:$version"
ls -l "$home/tmp"
