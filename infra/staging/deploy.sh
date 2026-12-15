#!/bin/sh
# Run by meritory-deploy.timer. Gets the latest compose file, lessons, and
# images, then recreates only the containers whose image or settings changed.
set -eu

BASE=https://raw.githubusercontent.com/CodeMakesMeSmile/Meritory/main/infra/staging
API_IMAGE=ghcr.io/codemakesmesmile/meritory-api:staging
cd /opt/meritory

curl -fsSL --retry 3 --max-time 60 -o compose.yml.new "$BASE/compose.yml"
# A broken file stays out, and the running stack keeps going
docker compose --file compose.yml.new config --quiet
mv compose.yml.new compose.yml

# What the last good deploy ran. An empty file, from a crash, counts as none.
last_lessons=
last_image=
if [ -f lessons/deployed ]
then
  read -r last_lessons last_image < lessons/deployed || true
fi

# Each version of the lessons has its own file name, so a new one recreates the api
if git -C lessons.git fetch --quiet --depth=1 origin bundle
then
  LESSONS_ID="$(git -C lessons.git rev-parse FETCH_HEAD:bundle.json)"
  if [ ! -f "lessons/$LESSONS_ID.json" ]
  then
    git -C lessons.git cat-file blob "$LESSONS_ID" > lessons/new
    mv lessons/new "lessons/$LESSONS_ID.json"
  fi
elif [ -n "$last_lessons" ]
then
  echo "Couldn't download the lessons, so the last good ones stay" >&2
  LESSONS_ID="$last_lessons"
else
  echo "Couldn't download the lessons, and the server has none yet" >&2
  exit 1
fi
export LESSONS_ID

docker compose pull --quiet
image="$(docker image inspect --format '{{.Id}}' "$API_IMAGE")"

# New code can need newer lessons, so check them together before they replace
# what's running
if [ "$LESSONS_ID $image" != "$last_lessons $last_image" ]
then
  docker run --rm --network none --memory 192m \
    --mount "type=bind,src=/opt/meritory/lessons/$LESSONS_ID.json,dst=/lessons/bundle.json,readonly" \
    "$API_IMAGE" node apps/api/src/check-content.ts /lessons/bundle.json
fi

docker compose up --detach --remove-orphans --wait --wait-timeout 300

echo "$LESSONS_ID $image" > lessons/deployed
# For compose commands run by hand, which don't know LESSONS_ID
ln -f "lessons/$LESSONS_ID.json" lessons/current.json
find lessons -name '*.json' ! -name "$LESSONS_ID.json" ! -name current.json -delete
docker image prune --force > /dev/null
