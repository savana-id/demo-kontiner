# demo-kontiner

A sample e-commerce app deployed to a [Kontiner](https://github.com/savana-id/kontiner)
cluster from GitHub Actions.

**Live demo:** https://demo-kt.pinuspintar.com/

- **app/**: Node.js (Express) storefront and REST API: products, cart, and checkout
  with transactional stock checks. Schema migrations and seed data run on startup.
- **deploy/box.yaml**: the Kontiner Box `shop`. It holds PostgreSQL 17 with a
  persistent volume, the `web` workload (2 replicas), a NodePort Service on `:30080`,
  and an Ingress for `demo-kt.pinuspintar.com` (TLS from the Secret `web-tls`, once it exists).
- **.github/workflows/deploy.yml**: on push to `main`, builds the image and pushes it
  to `ghcr.io/savana-id/demo-kontiner:<sha>`. It then pins that tag in the manifest and
  applies it with the `savana-id/kontiner` deploy action.

## API

| Method | Path | |
|---|---|---|
| GET | `/api/products` | list products |
| GET | `/api/products/:id` | one product |
| POST | `/api/products` | `{sku, name, description?, price_cents, stock?}` |
| GET | `/api/orders` | last 50 orders with items |
| POST | `/api/orders` | `{customer_name, customer_email, items:[{product_id, quantity}]}` |
| GET | `/ready`, `/healthz` | readiness (DB reachable) / liveness |

## Run locally

```sh
docker network create shop
docker run -d --name pg --network shop -e POSTGRES_USER=shop -e POSTGRES_DB=shop -e POSTGRES_PASSWORD=secret postgres:17-alpine
docker build -t shop app
docker run --rm --network shop -p 8080:8080 -e DB_HOST=pg -e DB_PASSWORD=secret shop
# open http://localhost:8080
```

## Cluster setup (one time, on the master)

```sh
# Database password, mounted into both workloads at /run/secrets/db/db_password
kt secret set shop db --from-literal db_password=$(openssl rand -hex 24)

# Pull credentials for the private image (see "Private image" below)
printf %s "$GHCR_PULL_TOKEN" > /tmp/ghcr-token
kt secret set shop ghcr --from-literal registry=ghcr.io \
  --from-literal username=<github-user> --from-file password=/tmp/ghcr-token
rm /tmp/ghcr-token

# Deployer identity for CI, scoped to the shop Box
kt master user create github-ci-shop --role deployer --box shop --valid-for 720h --out ci/
```

Repository secrets in the `production` environment:

| Secret | Value |
|---|---|
| `KONTINER_SERVER` | `https://kt.pinuspintar.com:9433` |
| `KONTINER_CA_CERT` | `ci/ca.crt` |
| `KONTINER_CLIENT_CERT` | `ci/client.crt` |
| `KONTINER_CLIENT_KEY` | `ci/client.key` |

The deployer certificate expires after 30 days. Re-issue it with
`kt master user rotate github-ci-shop --role deployer --box shop --valid-for 720h --out ci/`
and update the two client secrets.

### Requirements on the cluster

- The API must be reachable from GitHub-hosted runners at `kt.pinuspintar.com:9433`,
  and the master's server certificate must list that name. Add it to
  `KONTINER_MASTER_ADVERTISE` in `/etc/kontiner/master.env`, then restart `kontiner-master`.
  If the API stays internal, use a self-hosted runner instead.
- At least one regular worker node: `master-worker-node` only runs system Boxes.
- Kontiner with `imagePullSecrets` support on the master and every worker, so the
  `ghcr.io/savana-id/demo-kontiner` package can stay private.

### Private image

The `web` workload pulls a private ghcr.io package. Its credentials live in the Box
Secret `ghcr`, which the workload names in `imagePullSecrets`:

```yaml
  image: ghcr.io/savana-id/demo-kontiner:<sha>
  imagePullSecrets:
    - ref: ghcr
```

1. Create a GitHub token that can only read packages: a classic PAT with the
   `read:packages` scope, ideally from a bot account with read access to the package.
   Don't use the workflow's `GITHUB_TOKEN`: it expires when the job ends.
2. Store it once on the master with `kt secret set shop ghcr ...` (see above).
   Reading the token from a file keeps it out of the process list and shell history.
   A Docker config works too:
   `kt secret set shop ghcr --from-file config.json=./docker-config.json`
   (inline `auths` only, no credential helpers).
3. Deploy as usual. Before each pull, the worker assigned an instance fetches the
   Secret from the master. It is never written to the worker's disk, and other
   nodes never receive it.

To rotate the token, run `kt secret set` again. The next pull uses the new value,
without a rollout. If the Secret is missing, the instances wait with the reason
`image pull secret ghcr not available` (see `kt describe box shop`).

Without the Secret, a worker can still log in by itself, which also covers
standalone workers:
`printf %s "$TOKEN" | sudo kt worker registry-login ghcr.io --username <user> --password-stdin`.

## Operate

```sh
kt describe box shop
kt get inst --box shop
kt logs shop
kt rollback box shop --wait
```
