#!/bin/sh
# Run once as root on the staging server. Puts the deploy script and its timer
# in place, sets how long logs are kept, makes a key that reads the lessons, and
# makes an empty .env to fill in. Running it again updates the scripts and the
# log settings, and keeps the key and the .env.
set -eu

BASE=https://raw.githubusercontent.com/CodeMakesMeSmile/Meritory/main/infra/staging

install -d -m 0755 /opt/meritory
curl -fsSL --retry 3 --max-time 60 -o /opt/meritory/deploy.sh.new "$BASE/deploy.sh"
chmod 0755 /opt/meritory/deploy.sh.new
# Moved into place, since the timer may be running the old one
mv /opt/meritory/deploy.sh.new /opt/meritory/deploy.sh
curl -fsSL --retry 3 --max-time 60 -o /etc/systemd/system/meritory-deploy.service "$BASE/meritory-deploy.service"
curl -fsSL --retry 3 --max-time 60 -o /etc/systemd/system/meritory-deploy.timer "$BASE/meritory-deploy.timer"
systemctl daemon-reload

install -d -m 0755 /etc/systemd/journald.conf.d
curl -fsSL --retry 3 --max-time 60 -o /etc/systemd/journald.conf.d/zz-meritory.conf "$BASE/journald.conf"
systemctl restart systemd-journald

if [ ! -f /opt/meritory/.env ]
then
  curl -fsSL --retry 3 --max-time 60 -o /opt/meritory/.env "$BASE/.env.example"
fi
chmod 0600 /opt/meritory/.env

command -v git > /dev/null || apt-get install -y git
install -d -m 0755 /opt/meritory/lessons
if [ ! -f /opt/meritory/lessons_key ]
then
  ssh-keygen -q -t ed25519 -N '' -C meritory-staging -f /opt/meritory/lessons_key
fi
# GitHub's published host key, so the key is never offered to another server
echo 'github.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl' > /opt/meritory/known_hosts
git init --quiet --bare /opt/meritory/lessons.git
git -C /opt/meritory/lessons.git config core.sshCommand "ssh -F /dev/null -i /opt/meritory/lessons_key -o IdentitiesOnly=yes -o IdentityAgent=none -o UserKnownHostsFile=/opt/meritory/known_hosts -o GlobalKnownHostsFile=/dev/null -o StrictHostKeyChecking=yes -o ConnectTimeout=15 -o ServerAliveInterval=15"

if ! git -C /opt/meritory/lessons.git remote get-url origin > /dev/null 2>&1
then
  echo "Add this key to the repo that holds the lessons, as a deploy key without write access:"
  cat /opt/meritory/lessons_key.pub
  echo "Then run: git -C /opt/meritory/lessons.git remote add origin git@github.com:OWNER/REPO.git"
fi
echo "Fill in /opt/meritory/.env, then run: systemctl enable --now meritory-deploy.timer"
