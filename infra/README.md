# Infrastructure

A CDK app with one stack, `MeritoryStaging`. It builds one small Lightsail server for staging and a monthly budget alert. [Decision 0008](../docs/architecture/decisions/0008-staging-on-one-lightsail-server.md) says why.

| Path | What it does |
|---|---|
| `src/staging-stack.ts` | The server, its firewall, and the budget alert |
| `src/launch-script.sh` | Runs once on the server's first boot. It adds swap, Docker, and `cloudflared`. |
| `staging/compose.yml` | The web, API, worker, and Postgres containers |
| `staging/install.sh` | Puts the deploy script and its timer on a new server |
| `staging/deploy.sh` | Runs every 5 minutes. It pulls the newest compose file and images, then restarts what changed. |
| `staging/.env.example` | Every secret the server needs, and how to make it |

`pnpm --filter @meritory/infra synth` builds the template without deploying, and needs no AWS account. A deploy needs one, plus the `AlertEmail` parameter for the budget alerts.

To run your own copy, change `BASE` in `install.sh` and `deploy.sh`, and the image names in `compose.yml`, to your fork.
