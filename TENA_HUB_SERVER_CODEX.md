# TENA Hub Server Backend + Frontend — Codex Task

Build the TENA Hub Server.

TENA = The Edge Node Automation.

This is the main Plant Hub / Gateway server used to manage edge nodes.

## Purpose

The Hub Server should manage:

- edge node registration
- edge node heartbeat
- edge node inventory
- edge node health status
- artifact records
- deployment records
- simple web UI

For now, actual deployment execution can be mocked or stored as records only.

## Tech Stack

Backend:

- Python
- FastAPI
- SQLAlchemy
- SQLite for local development
- Pydantic
- Uvicorn

Frontend:

- React
- Vite
- TypeScript preferred
- Simple clean UI

## Backend Required Features

Implement APIs for:

- health check
- edge node register
- edge node heartbeat
- list edge nodes
- get edge node detail
- delete edge node
- register artifact metadata
- upload artifact file
- list artifacts
- create deployment record
- list deployment records
- update deployment status

## Suggested Backend Routes

```text
GET    /api/health

POST   /api/edge-nodes/register
POST   /api/edge-nodes/heartbeat
GET    /api/edge-nodes
GET    /api/edge-nodes/{node_id}
DELETE /api/edge-nodes/{node_id}

GET    /api/artifacts
POST   /api/artifacts/register
POST   /api/artifacts/{artifact_id}/upload
GET    /api/artifacts/{artifact_id}
DELETE /api/artifacts/{artifact_id}

GET    /api/deployments
POST   /api/deployments
GET    /api/deployments/{deployment_id}
POST   /api/deployments/{deployment_id}/mark-running
POST   /api/deployments/{deployment_id}/mark-success
POST   /api/deployments/{deployment_id}/mark-failed
```

## Main Models

Create simple models for:

### EdgeNode

Fields should include:

- node_id
- node_name
- hostname
- ip_address
- os_type
- runtime_type
- agent_version
- status
- cpu_percent
- memory_percent
- disk_percent
- last_seen

### HubArtifact

Fields should include:

- artifact_id
- name
- artifact_type
- image_name
- image_tag
- runtime
- version
- filename
- file_path
- file_size
- checksum_sha256
- status

### Deployment

Fields should include:

- deployment_id
- node_id
- artifact_id
- deployment_type
- deployment_status
- runtime_type
- target_path
- message
- requested_at
- completed_at

## Frontend Required Pages

Build simple pages:

- Dashboard
- Edge Nodes
- Artifacts
- Deployments

Dashboard should show counts.

Edge Nodes page should show a table of registered nodes and health values.

Artifacts page should show uploaded or registered artifacts.

Deployments page should show deployment records and allow creating a simple deployment record.

## Runtime

Backend port:

```text
8000
```

Frontend port:

```text
5173
```

Create:

```text
backend/run_backend.bat
frontend/run_frontend.bat
```

Enable CORS for the frontend.

## Notes

Keep it simple.
Do not use Kubernetes.
Podman is preferred, Docker compatible.
Do not implement authentication yet.
Do not implement full artifact sync yet.
Do not implement real container deployment yet.
