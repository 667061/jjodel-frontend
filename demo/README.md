# Demo: Jjodel with multi-level modelling (offline)

Runs the frontend of this branch in one Docker container. Offline mode keeps projects in the browser's local storage, so no back end is needed.

## Needs
- Docker Desktop, running, with at least 6 GB of memory for its VM (Settings → Resources; the build needs about 4 GB).
- Git.

## Run
```bash
git clone -b mlm https://github.com/667061/jjodel-frontend.git
cd jjodel-frontend
docker compose -f demo/compose.yaml up -d --build
```
The first build takes a few minutes; later starts take seconds. Open <http://localhost:8080>, click **Offline mode**, then **New Project** and choose **multi-level (MLM)**.

Another port: `DEMO_PORT=9090 docker compose -f demo/compose.yaml up -d --build`.

## Update to the newest `mlm`
```bash
git pull
docker compose -f demo/compose.yaml up -d --build
```

## Stop
```bash
docker compose -f demo/compose.yaml down
```
Projects stay in the browser (offline mode), not in the container.

## Without Docker
Node 22 (see `.nvmrc`):
```bash
cd frontend
npm ci --legacy-peer-deps
npm start
```
Then open <http://localhost:3000> and click **Offline mode**.
