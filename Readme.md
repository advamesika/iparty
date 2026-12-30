Readme.md
# iPARTY Docker

The frontend and API run together in the `app` container. PostgreSQL runs in a separate `db` container.

```powershell
docker compose up --build -d
```

Open http://localhost:8090. The API is mounted under `/api`.

Health checks:

- `app`: GET http://127.0.0.1:8080/healthz, which also checks the database connection.
- `db`: `pg_isready -U iparty -d iparty`.

Before production, replace `JWT_SECRET` and the PostgreSQL password in `docker-compose.yml`.