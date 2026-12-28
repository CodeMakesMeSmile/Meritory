# Infrastructure

A CDK app with one stack, `MeritoryStaging`. It builds one small Lightsail server for staging and a monthly budget alert. [Decision 0008](../docs/architecture/decisions/0008-staging-on-one-lightsail-server.md) says why.

| Path | What it does |
|---|---|
| `src/staging-stack.ts` | The server, its firewall, and the budget alert |
| `src/launch-script.sh` | Runs once on the server's first boot. It adds swap, Docker, and `cloudflared`. |
| `staging/compose.yml` | The web, API, worker, and Postgres containers |
| `staging/install.sh` | Puts the deploy script and its timer on a new server, and sets up where the lessons come from |
| `staging/deploy.sh` | Runs every 5 minutes. It gets the newest compose file, lessons, and images, then restarts what changed. |
| `staging/journald.conf` | Keeps the server's logs for no more than 30 days. `install.sh` puts it in place. |
| `staging/.env.example` | Every secret the server needs, and how to make it |

`pnpm --filter @meritory/infra synth` builds the template without deploying, and needs no AWS account. A deploy needs one, plus the `AlertEmail` parameter for the budget alerts.

`deploy.sh` downloads the lessons from the `bundle` branch of a GitHub repo, which holds the `bundle.json` that `pnpm content:build` writes. The API reads that file, mounted read-only, instead of the lessons built into its image. `install.sh` prints how to point the server at that repo. If the new API image can't read the lessons, nothing is restarted.

Every container logs to the server's journal, so `docker compose logs` and `journalctl` both work. Run `install.sh` again after `journald.conf` changes, because the timer doesn't pick that file up. To check the limit on the server:

- `systemd-analyze cat-config systemd/journald.conf` lists the settings in the order they're read, and the last one wins.
- `journalctl -o short-iso --no-pager | head -1` shows the oldest entry, which is always under 30 days.

### GitHub and Google sign-in

Both are optional. A provider with no credentials is off, and the sign-in pages leave its button out. Each one needs an OAuth app of its own for this server, with one return address:

| Provider | Authorized return address |
|---|---|
| GitHub | `https://<your address>/api/v1/auth/callback/github` |
| Google | `https://<your address>/api/v1/auth/callback/google` |

Put each client ID and secret in `/opt/meritory/.env`, then run `systemctl start meritory-deploy.service`. A client secret works like a password, so it never goes in the repo, a ticket, or a chat.

To run your own copy, change `BASE` in `install.sh` and `deploy.sh`, and the image names in `compose.yml` and `deploy.sh`, to your fork. It also needs a repo of your own with a `bundle` branch that holds your `bundle.json`.
