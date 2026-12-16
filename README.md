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
- The `ghcr.io/savana-id/demo-kontiner` package must be public, or workers cannot pull it.

## Operate

```sh
kt describe box shop
kt get inst --box shop
kt logs shop
kt rollback box shop --wait
```
