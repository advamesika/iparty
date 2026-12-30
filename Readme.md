Readme.md
# iPARTY Docker

The frontend and API run together in the `app` container. PostgreSQL runs in a separate `db` container.

```powershell
docker compose up --build -d
```

Open http://localhost:8090. The API is mounted under `/api`.

The AI party planner is available at `POST /api/v1/ai/party-plan`. Set `GEMINI_API_KEY` in the host environment before running Compose.

Health checks:

- `app`: GET http://127.0.0.1:8080/healthz, which also checks the database connection.
- `db`: `pg_isready -U iparty -d iparty`.

Before production, replace `JWT_SECRET` and the PostgreSQL password in `docker-compose.yml`.