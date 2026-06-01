from __future__ import annotations

import hashlib
import json
import threading
import time
import shutil
import uuid
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import httpx
from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from pydantic_settings import BaseSettings
from sqlalchemy import JSON, DateTime, ForeignKey, String, Text, create_engine
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column, sessionmaker


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class Settings(BaseSettings):
    database_url: str = "sqlite:///./data/tena_hub.db"
    artifact_cache_dir: Path = Path("data/artifact-cache")
    snapshot_dir: Path = Path("data/snapshots")
    artifact_server_url: str = "http://localhost:8090/api"
    request_timeout_seconds: float = 30

    class Config:
        env_file = ".env"

    def ensure_dirs(self) -> None:
        self.artifact_cache_dir.mkdir(parents=True, exist_ok=True)
        self.snapshot_dir.mkdir(parents=True, exist_ok=True)


settings = Settings()
settings.ensure_dirs()
_auto_import_jobs: set[str] = set()
_hub_import_lock = threading.Lock()

engine = create_engine(settings.database_url, connect_args={"check_same_thread": False})
SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False)


class Base(DeclarativeBase):
    pass


class EdgeNode(Base):
    __tablename__ = "edge_nodes"

    node_id: Mapped[str] = mapped_column(String(80), primary_key=True)
    node_name: Mapped[str] = mapped_column(String(160))
    edge_api_url: Mapped[str] = mapped_column(String(500))
    edge_api_token: Mapped[str] = mapped_column(String(500))
    ip_address: Mapped[str | None] = mapped_column(String(80), nullable=True)
    hostname: Mapped[str | None] = mapped_column(String(160), nullable=True)
    agent_version: Mapped[str | None] = mapped_column(String(80), nullable=True)
    os_type: Mapped[str | None] = mapped_column(String(80), nullable=True)
    architecture: Mapped[str | None] = mapped_column(String(80), nullable=True)
    platform_key: Mapped[str | None] = mapped_column(String(120), nullable=True)
    device_class: Mapped[str | None] = mapped_column(String(120), nullable=True)
    status: Mapped[str] = mapped_column(String(40), default="active")
    site: Mapped[str | None] = mapped_column(String(120), nullable=True)
    area: Mapped[str | None] = mapped_column(String(120), nullable=True)
    line: Mapped[str | None] = mapped_column(String(120), nullable=True)
    machine: Mapped[str | None] = mapped_column(String(120), nullable=True)
    role: Mapped[str | None] = mapped_column(String(120), nullable=True)
    config_version: Mapped[int] = mapped_column(default=1)
    monitoring_config: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    last_metrics: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    last_inventory: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    last_seen: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class BlockedNode(Base):
    __tablename__ = "blocked_nodes"

    node_id: Mapped[str] = mapped_column(String(80), primary_key=True)
    reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    removed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class HubSetting(Base):
    __tablename__ = "hub_settings"

    key: Mapped[str] = mapped_column(String(120), primary_key=True)
    value: Mapped[str] = mapped_column(Text)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class LogicalSlot(Base):
    __tablename__ = "logical_slots"

    slot_id: Mapped[str] = mapped_column(String(80), primary_key=True)
    name: Mapped[str] = mapped_column(String(160))
    node_id: Mapped[str | None] = mapped_column(ForeignKey("edge_nodes.node_id"), nullable=True)
    site: Mapped[str | None] = mapped_column(String(120), nullable=True)
    area: Mapped[str | None] = mapped_column(String(120), nullable=True)
    line: Mapped[str | None] = mapped_column(String(120), nullable=True)
    machine: Mapped[str | None] = mapped_column(String(120), nullable=True)
    role: Mapped[str | None] = mapped_column(String(120), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class HubArtifact(Base):
    __tablename__ = "hub_artifacts"

    artifact_id: Mapped[str] = mapped_column(String(80), primary_key=True)
    artifact_type: Mapped[str] = mapped_column(String(80))
    name: Mapped[str] = mapped_column(String(200))
    source_job_id: Mapped[str | None] = mapped_column(String(80), nullable=True)
    filename: Mapped[str | None] = mapped_column(String(300), nullable=True)
    file_path: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    file_size: Mapped[int | None] = mapped_column(nullable=True)
    checksum_sha256: Mapped[str | None] = mapped_column(String(64), nullable=True)
    metadata_json: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    status: Mapped[str] = mapped_column(String(40), default="cached")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class HubArtifactImportBlock(Base):
    __tablename__ = "hub_artifact_import_blocks"

    source_job_id: Mapped[str] = mapped_column(String(80), primary_key=True)
    reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class Workload(Base):
    __tablename__ = "workloads"

    workload_id: Mapped[str] = mapped_column(String(80), primary_key=True)
    slot_id: Mapped[str] = mapped_column(ForeignKey("logical_slots.slot_id"))
    node_id: Mapped[str] = mapped_column(ForeignKey("edge_nodes.node_id"))
    workload_type: Mapped[str] = mapped_column(String(80), default="nodered")
    name: Mapped[str] = mapped_column(String(160))
    slug: Mapped[str] = mapped_column(String(180))
    root_path: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    desired_state: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    actual_state: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    drift_status: Mapped[str] = mapped_column(String(40), default="unknown")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class WorkloadSnapshot(Base):
    __tablename__ = "workload_snapshots"

    snapshot_id: Mapped[str] = mapped_column(String(80), primary_key=True)
    workload_id: Mapped[str] = mapped_column(String(80))
    node_id: Mapped[str] = mapped_column(String(80))
    name: Mapped[str] = mapped_column(String(200))
    reason: Mapped[str | None] = mapped_column(String(200), nullable=True)
    file_path: Mapped[str] = mapped_column(String(1000))
    file_size: Mapped[int | None] = mapped_column(nullable=True)
    checksum_sha256: Mapped[str | None] = mapped_column(String(64), nullable=True)
    metadata_json: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class FlowPackage(Base):
    __tablename__ = "flow_packages"

    flow_package_id: Mapped[str] = mapped_column(String(80), primary_key=True)
    name: Mapped[str] = mapped_column(String(200))
    source_workload_id: Mapped[str | None] = mapped_column(String(80), nullable=True)
    source_node_id: Mapped[str | None] = mapped_column(String(80), nullable=True)
    source_flow_id: Mapped[str | None] = mapped_column(String(120), nullable=True)
    latest_version_id: Mapped[str | None] = mapped_column(String(80), nullable=True)
    metadata_json: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class FlowPackageVersion(Base):
    __tablename__ = "flow_package_versions"

    flow_version_id: Mapped[str] = mapped_column(String(80), primary_key=True)
    flow_package_id: Mapped[str] = mapped_column(String(80))
    version: Mapped[int] = mapped_column(default=1)
    package_json: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    source_workload_id: Mapped[str | None] = mapped_column(String(80), nullable=True)
    source_node_id: Mapped[str | None] = mapped_column(String(80), nullable=True)
    source_flow_id: Mapped[str | None] = mapped_column(String(120), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class Deployment(Base):
    __tablename__ = "deployments"

    deployment_id: Mapped[str] = mapped_column(String(80), primary_key=True)
    workload_id: Mapped[str] = mapped_column(ForeignKey("workloads.workload_id"))
    deployment_type: Mapped[str] = mapped_column(String(80))
    status: Mapped[str] = mapped_column(String(40), default="requested")
    bundle: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    message: Mapped[str | None] = mapped_column(Text, nullable=True)
    requested_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


Base.metadata.create_all(bind=engine)


def ensure_schema_updates() -> None:
    Base.metadata.create_all(bind=engine)
    with engine.begin() as connection:
        existing = {row[1] for row in connection.exec_driver_sql("PRAGMA table_info(edge_nodes)").fetchall()}
        for name, ddl in {
            "os_type": "ALTER TABLE edge_nodes ADD COLUMN os_type VARCHAR(80)",
            "architecture": "ALTER TABLE edge_nodes ADD COLUMN architecture VARCHAR(80)",
            "platform_key": "ALTER TABLE edge_nodes ADD COLUMN platform_key VARCHAR(120)",
            "device_class": "ALTER TABLE edge_nodes ADD COLUMN device_class VARCHAR(120)",
        }.items():
            if name not in existing:
                connection.exec_driver_sql(ddl)


ensure_schema_updates()


def get_db() -> Session:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def to_dict(obj: Any, exclude: set[str] | None = None) -> dict[str, Any]:
    exclude = exclude or set()
    return {
        column.name: getattr(obj, column.name)
        for column in obj.__table__.columns
        if column.name not in exclude
    }


def json_safe(value: Any) -> Any:
    if isinstance(value, datetime):
        return value.isoformat()
    if isinstance(value, Path):
        return str(value)
    if isinstance(value, dict):
        return {key: json_safe(item) for key, item in value.items()}
    if isinstance(value, list):
        return [json_safe(item) for item in value]
    return value


def edge_headers(node: EdgeNode) -> dict[str, str]:
    return {"Authorization": f"Bearer {node.edge_api_token}"}


def get_setting(db: Session, key: str, default: str) -> str:
    setting = db.get(HubSetting, key)
    return setting.value if setting else default


def set_setting(db: Session, key: str, value: str) -> None:
    setting = db.get(HubSetting, key) or HubSetting(key=key, value=value)
    setting.value = value
    setting.updated_at = utcnow()
    db.merge(setting)
    db.commit()


def artifact_server_url(db: Session) -> str:
    return get_setting(db, "artifact_server_url", "http://localhost:8090/api").rstrip("/")


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def snapshot_manifest(path: Path) -> dict[str, Any]:
    try:
        with zipfile.ZipFile(path) as archive:
            with archive.open("tena-snapshot.json") as manifest_file:
                return json.loads(manifest_file.read().decode("utf-8"))
    except (KeyError, OSError, zipfile.BadZipFile, json.JSONDecodeError, UnicodeDecodeError):
        return {}


class EdgeNodeCreate(BaseModel):
    node_name: str
    edge_api_url: str
    edge_api_token: str
    ip_address: str | None = None
    site: str | None = None
    area: str | None = None
    line: str | None = None
    machine: str | None = None
    role: str | None = None
    monitoring_config: dict[str, Any] = Field(default_factory=dict)


class HeartbeatIn(BaseModel):
    node_id: str
    metrics: dict[str, Any] = Field(default_factory=dict)
    runtime: dict[str, Any] = Field(default_factory=dict)
    inventory: dict[str, Any] | None = None
    events: list[dict[str, Any]] = Field(default_factory=list)


class SlotCreate(BaseModel):
    name: str
    node_id: str | None = None
    site: str | None = None
    area: str | None = None
    line: str | None = None
    machine: str | None = None
    role: str | None = None


class WorkloadCreate(BaseModel):
    slot_id: str | None = None
    node_id: str
    name: str
    slug: str
    workload_type: str = "nodered"
    artifact_id: str | None = None
    runtime_type: str = "podman"
    container_name: str | None = None
    host_port: int | None = None
    container_port: int | None = None
    restart_policy: str = "unless-stopped"
    start_after_deploy: bool = True
    desired_state: dict[str, Any] = Field(default_factory=dict)


class ContainerPortMapping(BaseModel):
    host_port: int
    container_port: int
    protocol: str = "tcp"


class ContainerDeployRequest(BaseModel):
    node_id: str
    artifact_id: str
    container_name: str
    workload_type: str = "generic-container"
    runtime_type: str = "podman"
    ports: list[ContainerPortMapping] = Field(default_factory=list)
    host_data_path: str | None = None
    environment: dict[str, str] = Field(default_factory=dict)
    restart_policy: str = "unless-stopped"
    start_after_deploy: bool = True
    force: bool = False


class ArtifactRegister(BaseModel):
    artifact_type: str
    name: str
    source_job_id: str | None = None
    metadata: dict[str, Any] = Field(default_factory=dict)


class DeploymentCreate(BaseModel):
    workload_id: str
    deployment_type: str
    bundle: dict[str, Any] = Field(default_factory=dict)


class ArtifactDeployRequest(BaseModel):
    node_id: str
    force: bool = False


class EdgeImageRemoveRequest(BaseModel):
    image: str
    force: bool = False


class ContainerAction(BaseModel):
    container_name: str


class WorkloadSnapshotRequest(BaseModel):
    reason: str = "manual"


class WorkloadRollbackRequest(BaseModel):
    create_pre_snapshot: bool = True
    start_after_restore: bool = True


class NodeRedDisableFlowsRequest(BaseModel):
    start_after_disable: bool = True


class NodeRedFlowStateRequest(BaseModel):
    disabled: bool


class FlowPackageSaveRequest(BaseModel):
    workload_id: str
    flow_id: str


class FlowPackageDeployRequest(BaseModel):
    target_workload_ids: list[str] = Field(default_factory=list)
    flow_version_id: str | None = None
    overwrite: bool = True
    disable_on_deploy: bool = True


class FlowPackageRenameRequest(BaseModel):
    name: str


class FlowCompatibilityRequest(BaseModel):
    target_workload_ids: list[str] = Field(default_factory=list)
    flow_version_id: str | None = None


class SnapshotDeleteRequest(BaseModel):
    snapshot_ids: list[str] = Field(default_factory=list)


class ArtifactJobRequest(BaseModel):
    job_name: str | None = None
    image_name: str | None = None
    container_images: list[str] = Field(default_factory=list)
    pip_packages: list[str] = Field(default_factory=list)
    platform: str | None = None
    available_platforms: list[str] = Field(default_factory=list)
    notes: str | None = None


class ImagePlatformRequest(BaseModel):
    image_name: str


class HubSettingsUpdate(BaseModel):
    artifact_server_url: str


app = FastAPI(title="TENA Hub Server")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.mount("/static", StaticFiles(directory=Path(__file__).parent / "static"), name="static")


@app.on_event("startup")
def start_auto_import_scanner() -> None:
    threading.Thread(target=auto_import_completed_jobs_loop, daemon=True).start()


@app.get("/")
def index() -> FileResponse:
    return FileResponse(Path(__file__).parent / "static" / "index.html")


@app.get("/dashboard")
@app.get("/nodes")
@app.get("/edge-nodes")
@app.get("/artifacts")
@app.get("/artifact")
@app.get("/containers")
@app.get("/flows")
@app.get("/settings")
def hub_page() -> FileResponse:
    return FileResponse(Path(__file__).parent / "static" / "index.html")


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok", "service": "tena-hub"}


@app.get("/api/settings")
def read_settings(db: Session = Depends(get_db)) -> dict[str, Any]:
    return {"artifact_server_url": artifact_server_url(db)}


@app.put("/api/settings")
def update_settings(payload: HubSettingsUpdate, db: Session = Depends(get_db)) -> dict[str, Any]:
    url = payload.artifact_server_url.strip().rstrip("/")
    if not url:
        raise HTTPException(status_code=400, detail="Artifact Server URL is required")
    set_setting(db, "artifact_server_url", url)
    return {"artifact_server_url": url}


@app.post("/api/settings/test-artifact")
def test_artifact_settings(payload: HubSettingsUpdate) -> dict[str, Any]:
    url = payload.artifact_server_url.strip().rstrip("/")
    if not url:
        raise HTTPException(status_code=400, detail="Artifact Server URL is required")
    try:
        response = httpx.get(f"{url}/health", timeout=settings.request_timeout_seconds)
        response.raise_for_status()
        return {"ok": True, "url": url, "response": response.json()}
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=502, detail=f"Artifact Server test failed: {exc}") from exc


@app.post("/api/edge-nodes/configure")
def configure_edge_node(payload: EdgeNodeCreate, db: Session = Depends(get_db)) -> dict[str, Any]:
    url = payload.edge_api_url.rstrip("/")
    try:
        response = httpx.get(
            f"{url}/node/info",
            headers={"Authorization": f"Bearer {payload.edge_api_token}"},
            timeout=settings.request_timeout_seconds,
        )
        response.raise_for_status()
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=400, detail=f"Edge validation failed: {exc}") from exc

    info = response.json()
    node_id = info.get("node_id")
    if not node_id:
        raise HTTPException(status_code=400, detail="Edge did not return node_id")
    if db.get(BlockedNode, node_id):
        raise HTTPException(status_code=409, detail="Node is blocked; reconnect it first")

    node = db.get(EdgeNode, node_id) or EdgeNode(node_id=node_id, node_name=payload.node_name)
    node.node_name = payload.node_name
    node.edge_api_url = url
    node.edge_api_token = payload.edge_api_token
    node.ip_address = payload.ip_address or info.get("ip_address")
    node.hostname = info.get("hostname")
    node.agent_version = info.get("agent_version")
    node.os_type = info.get("os_type")
    node.architecture = info.get("architecture")
    node.platform_key = info.get("platform_key")
    node.status = "active"
    node.site = payload.site
    node.area = payload.area
    node.line = payload.line
    node.machine = payload.machine
    node.role = payload.role
    node.monitoring_config = payload.monitoring_config or {
        "heartbeat_interval_seconds": 15,
        "metrics_interval_seconds": 15,
        "inventory_interval_seconds": 120,
    }
    node.updated_at = utcnow()
    db.merge(node)
    db.commit()
    return to_dict(node, exclude={"edge_api_token"})


@app.get("/api/edge-nodes")
def list_edge_nodes(db: Session = Depends(get_db)) -> list[dict[str, Any]]:
    return [to_dict(node, exclude={"edge_api_token"}) for node in db.query(EdgeNode).all()]


@app.get("/api/edge-nodes/{node_id}")
def get_edge_node(node_id: str, db: Session = Depends(get_db)) -> dict[str, Any]:
    node = db.get(EdgeNode, node_id)
    if not node:
        raise HTTPException(status_code=404, detail="Node not found")
    return to_dict(node, exclude={"edge_api_token"})


def call_edge_get(node: EdgeNode, path: str) -> Any:
    try:
        response = httpx.get(
            f"{node.edge_api_url}{path}",
            headers=edge_headers(node),
            timeout=settings.request_timeout_seconds,
        )
        response.raise_for_status()
        return response.json()
    except httpx.HTTPStatusError as exc:
        raise HTTPException(status_code=exc.response.status_code, detail=exc.response.text) from exc
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=502, detail=f"Edge request failed: {exc}") from exc


def call_edge_post(node: EdgeNode, path: str, payload: dict[str, Any]) -> Any:
    try:
        response = httpx.post(
            f"{node.edge_api_url}{path}",
            headers=edge_headers(node),
            json=payload,
            timeout=None,
        )
        response.raise_for_status()
        return response.json()
    except httpx.HTTPStatusError as exc:
        try:
            detail = exc.response.json().get("detail", exc.response.text)
        except json.JSONDecodeError:
            detail = exc.response.text
        raise HTTPException(status_code=exc.response.status_code, detail=detail) from exc
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=502, detail=f"Edge request failed: {exc}") from exc


@app.get("/api/edge-nodes/{node_id}/live")
def get_edge_node_live(node_id: str, db: Session = Depends(get_db)) -> dict[str, Any]:
    node = db.get(EdgeNode, node_id)
    if not node:
        raise HTTPException(status_code=404, detail="Node not found")

    result: dict[str, Any] = {
        "node": to_dict(node, exclude={"edge_api_token"}),
        "errors": {},
    }
    for key, path in {
        "info": "/node/info",
        "host": "/host/info",
        "metrics": "/host/metrics",
        "runtime": "/runtime/info",
        "containers": "/containers",
        "images": "/images",
        "workloads": "/workloads",
    }.items():
        try:
            result[key] = call_edge_get(node, path)
        except HTTPException as exc:
            result["errors"][key] = exc.detail
    return result


@app.get("/api/edge-nodes-live")
def get_all_edge_nodes_live(db: Session = Depends(get_db)) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    for node in db.query(EdgeNode).all():
        row: dict[str, Any] = {
            "node": to_dict(node, exclude={"edge_api_token"}),
            "node_id": node.node_id,
            "node_name": node.node_name,
            "errors": {},
        }
        for key, path in {"containers": "/containers", "runtime": "/runtime/info"}.items():
            try:
                row[key] = call_edge_get(node, path)
            except HTTPException as exc:
                row["errors"][key] = exc.detail
        rows.append(row)
    return rows


@app.delete("/api/edge-nodes/{node_id}")
def remove_edge_node(node_id: str, reason: str | None = None, db: Session = Depends(get_db)) -> dict[str, str]:
    node = db.get(EdgeNode, node_id)
    if not node:
        raise HTTPException(status_code=404, detail="Node not found")
    db.delete(node)
    db.merge(BlockedNode(node_id=node_id, reason=reason))
    db.commit()
    return {"status": "blocked", "node_id": node_id}


@app.post("/api/edge-nodes/{node_id}/reconnect")
def reconnect_edge_node(node_id: str, db: Session = Depends(get_db)) -> dict[str, str]:
    blocked = db.get(BlockedNode, node_id)
    if blocked:
        db.delete(blocked)
        db.commit()
    return {"status": "unblocked", "node_id": node_id}


@app.post("/api/edge-nodes/heartbeat")
def receive_heartbeat(payload: HeartbeatIn, db: Session = Depends(get_db)) -> dict[str, Any]:
    if db.get(BlockedNode, payload.node_id):
        raise HTTPException(status_code=403, detail="Node is blocked")
    node = db.get(EdgeNode, payload.node_id)
    if not node:
        raise HTTPException(status_code=404, detail="Node is not configured in this Hub")
    node.status = "online"
    node.last_seen = utcnow()
    node.last_metrics = {"host": payload.metrics, "runtime": payload.runtime, "events": payload.events}
    if payload.inventory is not None:
        node.last_inventory = payload.inventory
    node.updated_at = utcnow()
    db.commit()
    return {
        "accepted": True,
        "config_version": node.config_version,
        "config": node.monitoring_config,
    }


@app.post("/api/logical-slots")
def create_slot(payload: SlotCreate, db: Session = Depends(get_db)) -> dict[str, Any]:
    slot = LogicalSlot(slot_id=uuid.uuid4().hex, **payload.model_dump())
    db.add(slot)
    db.commit()
    return to_dict(slot)


@app.get("/api/logical-slots")
def list_slots(db: Session = Depends(get_db)) -> list[dict[str, Any]]:
    return [to_dict(slot) for slot in db.query(LogicalSlot).all()]


@app.post("/api/workloads")
def create_workload(payload: WorkloadCreate, db: Session = Depends(get_db)) -> dict[str, Any]:
    node = db.get(EdgeNode, payload.node_id)
    if not node:
        raise HTTPException(status_code=404, detail="Node not found")
    slot = db.get(LogicalSlot, payload.slot_id) if payload.slot_id else None
    if payload.slot_id and not slot:
        raise HTTPException(status_code=404, detail="Slot not found")

    desired = payload.desired_state | {
        "artifact_id": payload.artifact_id,
        "runtime_type": payload.runtime_type,
        "container_name": payload.container_name or payload.slug,
        "host_port": payload.host_port,
        "container_port": payload.container_port,
        "restart_policy": payload.restart_policy,
        "start_after_deploy": payload.start_after_deploy,
        "status": "draft",
    }
    workload = Workload(
        workload_id=uuid.uuid4().hex,
        slot_id=payload.slot_id or ensure_default_slot(db),
        node_id=payload.node_id,
        name=payload.name,
        slug=payload.slug,
        workload_type=payload.workload_type,
        desired_state=desired,
        drift_status="draft",
    )
    db.add(workload)
    db.commit()
    return to_dict(workload)


@app.get("/api/workloads")
def list_workloads(db: Session = Depends(get_db)) -> list[dict[str, Any]]:
    return [to_dict(item) for item in db.query(Workload).all()]


def workload_and_node_or_404(db: Session, workload_id: str) -> tuple[Workload, EdgeNode]:
    workload = db.get(Workload, workload_id)
    if not workload:
        raise HTTPException(status_code=404, detail="Workload not found")
    node = db.get(EdgeNode, workload.node_id)
    if not node:
        raise HTTPException(status_code=404, detail="Edge node not found")
    return workload, node


@app.post("/api/workloads/{workload_id}/nodered/runtime-controls")
def enable_workload_nodered_runtime_controls(workload_id: str, db: Session = Depends(get_db)) -> dict[str, Any]:
    workload, node = workload_and_node_or_404(db, workload_id)
    if workload.workload_type != "nodered":
        raise HTTPException(status_code=409, detail="Workload is not Node-RED")
    result = call_edge_post(node, f"/workloads/{workload.slug}/nodered/runtime-controls", {})
    workload.actual_state = (workload.actual_state or {}) | {"node_red_runtime_controls": result}
    workload.updated_at = utcnow()
    db.commit()
    return {"status": "runtime_controls_enabled", "workload": to_dict(workload), "edge_result": result}


@app.post("/api/workloads/{workload_id}/nodered/disable-flows")
def disable_workload_nodered_flows(
    workload_id: str,
    payload: NodeRedDisableFlowsRequest,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    workload, node = workload_and_node_or_404(db, workload_id)
    if workload.workload_type != "nodered":
        raise HTTPException(status_code=409, detail="Workload is not Node-RED")
    result = call_edge_post(
        node,
        f"/workloads/{workload.slug}/nodered/disable-flows",
        {
            "runtime_type": (workload.desired_state or {}).get("runtime_type"),
            "start_after_disable": payload.start_after_disable,
        },
    )
    workload.actual_state = result
    workload.drift_status = "in_sync"
    workload.updated_at = utcnow()
    workload.desired_state = (workload.desired_state or {}) | {
        "status": "flows_disabled",
        "flows_disabled_at": utcnow().isoformat(),
    }
    db.commit()
    return {"status": "flows_disabled", "workload": to_dict(workload), "edge_result": result}


@app.get("/api/workloads/{workload_id}/nodered/flows")
def list_workload_nodered_flows(workload_id: str, db: Session = Depends(get_db)) -> dict[str, Any]:
    workload, node = workload_and_node_or_404(db, workload_id)
    if workload.workload_type != "nodered":
        raise HTTPException(status_code=409, detail="Workload is not Node-RED")
    return call_edge_get(node, f"/workloads/{workload.slug}/nodered/flows")


@app.post("/api/workloads/{workload_id}/nodered/flows/{flow_id}/state")
def set_workload_nodered_flow_state(
    workload_id: str,
    flow_id: str,
    payload: NodeRedFlowStateRequest,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    workload, node = workload_and_node_or_404(db, workload_id)
    if workload.workload_type != "nodered":
        raise HTTPException(status_code=409, detail="Workload is not Node-RED")
    result = call_edge_post(node, f"/workloads/{workload.slug}/nodered/flows/{flow_id}/state", payload.model_dump())
    return {"status": "updated", "workload": to_dict(workload), "edge_result": result}


@app.post("/api/flow-packages/from-workload")
def save_flow_package_from_workload(payload: FlowPackageSaveRequest, db: Session = Depends(get_db)) -> dict[str, Any]:
    workload, node = workload_and_node_or_404(db, payload.workload_id)
    if workload.workload_type != "nodered":
        raise HTTPException(status_code=409, detail="Workload is not Node-RED")
    package_json = call_edge_get(node, f"/workloads/{workload.slug}/nodered/flows/{payload.flow_id}")
    name = package_json.get("label") or payload.flow_id
    flow_package = (
        db.query(FlowPackage)
        .filter(FlowPackage.name == name, FlowPackage.source_workload_id == workload.workload_id)
        .first()
    )
    if not flow_package:
        flow_package = FlowPackage(
            flow_package_id=uuid.uuid4().hex,
            name=name,
            source_workload_id=workload.workload_id,
            source_node_id=workload.node_id,
            source_flow_id=payload.flow_id,
            metadata_json=json_safe({"source_workload": to_dict(workload), "source_node": to_dict(node, exclude={"edge_api_token"})}),
        )
        db.add(flow_package)
        db.flush()
    latest = (
        db.query(FlowPackageVersion)
        .filter(FlowPackageVersion.flow_package_id == flow_package.flow_package_id)
        .order_by(FlowPackageVersion.version.desc())
        .first()
    )
    version_number = (latest.version if latest else 0) + 1
    version = FlowPackageVersion(
        flow_version_id=uuid.uuid4().hex,
        flow_package_id=flow_package.flow_package_id,
        version=version_number,
        package_json=json_safe(package_json),
        source_workload_id=workload.workload_id,
        source_node_id=workload.node_id,
        source_flow_id=payload.flow_id,
    )
    db.add(version)
    flow_package.latest_version_id = version.flow_version_id
    flow_package.updated_at = utcnow()
    db.commit()
    return {"status": "saved", "package": to_dict(flow_package), "version": to_dict(version)}


@app.get("/api/flow-packages")
def list_flow_packages(db: Session = Depends(get_db)) -> list[dict[str, Any]]:
    packages = db.query(FlowPackage).order_by(FlowPackage.updated_at.desc()).all()
    result = []
    for package in packages:
        versions = (
            db.query(FlowPackageVersion)
            .filter(FlowPackageVersion.flow_package_id == package.flow_package_id)
            .order_by(FlowPackageVersion.version.desc())
            .all()
        )
        row = to_dict(package)
        row["versions"] = [to_dict(version) for version in versions]
        result.append(row)
    return result


@app.delete("/api/flow-packages/{flow_package_id}")
def delete_flow_package(flow_package_id: str, db: Session = Depends(get_db)) -> dict[str, Any]:
    package = db.get(FlowPackage, flow_package_id)
    if not package:
        raise HTTPException(status_code=404, detail="Flow package not found")
    versions = db.query(FlowPackageVersion).filter(FlowPackageVersion.flow_package_id == flow_package_id).all()
    for version in versions:
        db.delete(version)
    db.delete(package)
    db.commit()
    return {"status": "deleted", "flow_package_id": flow_package_id, "versions_deleted": len(versions)}


@app.patch("/api/flow-packages/{flow_package_id}")
def rename_flow_package(flow_package_id: str, payload: FlowPackageRenameRequest, db: Session = Depends(get_db)) -> dict[str, Any]:
    package = db.get(FlowPackage, flow_package_id)
    if not package:
        raise HTTPException(status_code=404, detail="Flow package not found")
    name = payload.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="Flow package name cannot be empty")
    package.name = name[:200]
    package.updated_at = utcnow()
    db.commit()
    return {"status": "renamed", "package": to_dict(package)}


def flow_package_version_or_404(db: Session, flow_package_id: str, version_id: str | None = None) -> tuple[FlowPackage, FlowPackageVersion]:
    package = db.get(FlowPackage, flow_package_id)
    if not package:
        raise HTTPException(status_code=404, detail="Flow package not found")
    selected_version_id = version_id or package.latest_version_id
    version = db.get(FlowPackageVersion, selected_version_id) if selected_version_id else None
    if not version:
        raise HTTPException(status_code=404, detail="Flow package version not found")
    return package, version


def required_node_types(package_json: dict[str, Any]) -> list[str]:
    if package_json.get("node_types"):
        return sorted(set(package_json.get("node_types") or []))
    nodes = package_json.get("nodes") or []
    return sorted({
        node.get("type")
        for node in nodes
        if isinstance(node, dict) and node.get("type") and not str(node.get("type")).startswith("subflow:")
    })


def compatible_node_type(node_type: str, inventory: dict[str, Any]) -> bool:
    if node_type in set(inventory.get("core_node_types") or []):
        return True
    packages = set(inventory.get("installed_packages") or [])
    dependencies = set((inventory.get("dependencies") or {}).keys())
    compact = node_type.replace(" ", "-")
    candidates = {
        node_type,
        compact,
        f"node-red-node-{compact}",
        f"node-red-contrib-{compact}",
    }
    return bool((packages | dependencies) & candidates)


@app.post("/api/flow-packages/{flow_package_id}/compatibility")
def check_flow_package_compatibility(
    flow_package_id: str,
    payload: FlowCompatibilityRequest,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    package, version = flow_package_version_or_404(db, flow_package_id, payload.flow_version_id)
    required = required_node_types(version.package_json)
    results = []
    for workload_id in payload.target_workload_ids:
        workload, node = workload_and_node_or_404(db, workload_id)
        if workload.workload_type != "nodered":
            results.append({"workload_id": workload_id, "status": "failed", "error": "Target is not Node-RED"})
            continue
        try:
            inventory = call_edge_get(node, f"/workloads/{workload.slug}/nodered/inventory")
            missing = [node_type for node_type in required if not compatible_node_type(node_type, inventory)]
            results.append({
                "workload_id": workload_id,
                "node_id": workload.node_id,
                "status": "compatible" if not missing else "warning",
                "required_node_types": required,
                "missing_node_types": missing,
                "installed_packages": inventory.get("installed_packages") or [],
                "package_json_present": inventory.get("package_json_present"),
            })
        except HTTPException as exc:
            results.append({"workload_id": workload_id, "node_id": workload.node_id, "status": "failed", "error": exc.detail})
    status = "compatible" if all(item["status"] == "compatible" for item in results) else "warning"
    return {"status": status, "package": to_dict(package), "version": to_dict(version), "required_node_types": required, "results": results}


@app.post("/api/flow-packages/{flow_package_id}/deploy")
def deploy_flow_package(flow_package_id: str, payload: FlowPackageDeployRequest, db: Session = Depends(get_db)) -> dict[str, Any]:
    package, version = flow_package_version_or_404(db, flow_package_id, payload.flow_version_id)
    results = []
    for workload_id in payload.target_workload_ids:
        workload, node = workload_and_node_or_404(db, workload_id)
        if workload.workload_type != "nodered":
            results.append({"workload_id": workload_id, "status": "skipped", "error": "Target is not Node-RED"})
            continue
        try:
            edge_result = call_edge_post(
                node,
                f"/workloads/{workload.slug}/nodered/deploy-flow",
                {
                    "package": version.package_json,
                    "overwrite": payload.overwrite,
                    "disable_on_deploy": payload.disable_on_deploy,
                },
            )
            results.append({"workload_id": workload_id, "node_id": workload.node_id, "status": "deployed", "edge_result": edge_result})
        except HTTPException as exc:
            results.append({"workload_id": workload_id, "node_id": workload.node_id, "status": "failed", "error": exc.detail})
    status = "failed" if any(item["status"] == "failed" for item in results) else "completed"
    return {"status": status, "package": to_dict(package), "version": to_dict(version), "results": results}


def quote_compose_value(value: Any) -> str:
    text = str(value).replace('"', '\\"')
    return f'"{text}"'


def ensure_default_slot(db: Session) -> str:
    slot_id = "default-containers"
    slot = db.get(LogicalSlot, slot_id)
    if not slot:
        db.add(LogicalSlot(slot_id=slot_id, name="Default Containers", role="containers"))
        db.flush()
    return slot_id


def safe_workload_slug(value: str) -> str:
    slug = "".join(char if char.isalnum() or char in "-_" else "-" for char in value.strip().lower())
    slug = "-".join(part for part in slug.split("-") if part)
    if not slug:
        raise HTTPException(status_code=400, detail="Container name is required")
    return slug[:80]


def parse_environment_lines(value: str | None) -> dict[str, str]:
    result: dict[str, str] = {}
    for line in (value or "").splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        if "=" not in line:
            raise HTTPException(status_code=400, detail=f"Environment line must be KEY=value: {line}")
        key, env_value = line.split("=", 1)
        key = key.strip()
        if not key:
            raise HTTPException(status_code=400, detail="Environment key cannot be empty")
        result[key] = env_value.strip()
    return result


def artifact_platform(artifact: HubArtifact) -> str:
    job = (artifact.metadata_json or {}).get("artifact_job") or {}
    return job.get("platform") or (job.get("manifest_json") or {}).get("platform") or "unknown"


def generate_compose_yaml(workload: Workload, artifact: HubArtifact) -> str:
    desired = workload.desired_state or {}
    image = artifact_image_refs(artifact)[0]
    container_name = desired.get("container_name") or workload.slug
    restart = desired.get("restart_policy") or "unless-stopped"
    ports = desired.get("ports") or []
    if not ports and desired.get("host_port") and desired.get("container_port"):
        ports = [{"host_port": desired.get("host_port"), "container_port": desired.get("container_port"), "protocol": "tcp"}]
    environment = desired.get("environment") or {}
    host_data_path = desired.get("host_data_path")
    lines = [
        "services:",
        f"  {workload.slug}:",
        f"    image: {image}",
        f"    container_name: {container_name}",
        f"    restart: {restart}",
    ]
    if ports:
        lines.append("    ports:")
        for port in ports:
            protocol = port.get("protocol") or "tcp"
            suffix = "" if protocol == "tcp" else f"/{protocol}"
            lines.append(f'      - "{port.get("host_port")}:{port.get("container_port")}{suffix}"')
    if environment:
        lines.append("    environment:")
        for key, value in sorted(environment.items()):
            lines.append(f"      {key}: {quote_compose_value(value)}")
    lines.append("    volumes:")
    lines.append(f"      - {quote_compose_value(f'{host_data_path}:/data' if host_data_path else './data:/data')}")
    return "\n".join(lines) + "\n"


@app.post("/api/workloads/{workload_id}/deploy")
def deploy_workload(workload_id: str, request: Request, db: Session = Depends(get_db)) -> dict[str, Any]:
    workload = db.get(Workload, workload_id)
    if not workload:
        raise HTTPException(status_code=404, detail="Workload not found")
    node = db.get(EdgeNode, workload.node_id)
    if not node:
        raise HTTPException(status_code=404, detail="Node not found")
    artifact_id = (workload.desired_state or {}).get("artifact_id")
    artifact = db.get(HubArtifact, artifact_id)
    if not artifact:
        raise HTTPException(status_code=404, detail="Hub artifact not found")

    image_refs = artifact_image_refs(artifact)
    images = call_edge_get(node, "/images")
    if image_refs and not edge_has_image(images, image_refs[0]):
        call_edge_post(
            node,
            "/runtime/load-image",
            {
                "artifact_url": str(request.url_for("download_artifact", artifact_id=artifact.artifact_id)),
                "checksum_sha256": artifact.checksum_sha256,
                "filename": artifact.filename or f"{artifact.artifact_id}.zip",
                "runtime_type": (workload.desired_state or {}).get("runtime_type"),
            },
        )
    compose_yaml = generate_compose_yaml(workload, artifact)
    result = call_edge_post(
        node,
        "/workloads/deploy-compose",
        {
            "slug": workload.slug,
            "workload_type": workload.workload_type,
            "compose_yaml": compose_yaml,
            "runtime_type": (workload.desired_state or {}).get("runtime_type"),
            "start_after_deploy": bool((workload.desired_state or {}).get("start_after_deploy", True)),
            "force": True,
        },
    )
    workload.desired_state = (workload.desired_state or {}) | {"compose_yaml": compose_yaml, "status": "deployed"}
    workload.actual_state = result
    workload.root_path = result.get("root_path")
    workload.drift_status = "in_sync"
    workload.updated_at = utcnow()
    db.commit()
    return to_dict(workload)


@app.post("/api/workloads/{workload_id}/remove")
def remove_workload(workload_id: str, db: Session = Depends(get_db)) -> dict[str, Any]:
    workload = db.get(Workload, workload_id)
    if not workload:
        raise HTTPException(status_code=404, detail="Workload not found")
    node = db.get(EdgeNode, workload.node_id)
    if not node:
        raise HTTPException(status_code=404, detail="Node not found")
    result = call_edge_post(
        node,
        "/runtime/compose-down",
        {
            "slug": workload.slug,
            "compose_file": "compose.yaml",
        },
    )
    name = workload.name
    db.delete(workload)
    db.commit()
    return {"status": "removed", "name": name, "edge_result": result, "data_retained": True}


@app.post("/api/workloads/{workload_id}/snapshot")
def snapshot_workload(workload_id: str, payload: WorkloadSnapshotRequest, db: Session = Depends(get_db)) -> dict[str, Any]:
    workload = db.get(Workload, workload_id)
    if not workload:
        raise HTTPException(status_code=404, detail="Workload not found")
    node = db.get(EdgeNode, workload.node_id)
    if not node:
        raise HTTPException(status_code=404, detail="Node not found")
    snapshot_id = uuid.uuid4().hex
    snapshot_dir = settings.snapshot_dir / snapshot_id
    snapshot_dir.mkdir(parents=True, exist_ok=True)
    filename = f"{workload.slug}_{utcnow().strftime('%Y%m%dT%H%M%SZ')}.zip"
    target = snapshot_dir / filename
    try:
        with httpx.stream(
            "POST",
            f"{node.edge_api_url}/workloads/snapshot-folder",
            headers=edge_headers(node),
            json={"slug": workload.slug, "reason": payload.reason},
            timeout=None,
        ) as response:
            response.raise_for_status()
            with target.open("wb") as fh:
                for chunk in response.iter_bytes():
                    fh.write(chunk)
    except httpx.HTTPStatusError as exc:
        try:
            detail = exc.response.json().get("detail", exc.response.text)
        except json.JSONDecodeError:
            detail = exc.response.text
        raise HTTPException(status_code=exc.response.status_code, detail=detail) from exc
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=502, detail=f"Edge snapshot failed: {exc}") from exc
    manifest = snapshot_manifest(target)
    snapshot = WorkloadSnapshot(
        snapshot_id=snapshot_id,
        workload_id=workload.workload_id,
        node_id=workload.node_id,
        name=workload.name,
        reason=payload.reason,
        file_path=str(target),
        file_size=target.stat().st_size,
        checksum_sha256=sha256_file(target),
        metadata_json=json_safe({
            "workload": to_dict(workload),
            "node": to_dict(node, exclude={"edge_api_token"}),
            "snapshot_manifest": manifest,
        }),
    )
    db.add(snapshot)
    db.commit()
    return to_dict(snapshot)


@app.get("/api/workload-snapshots")
def list_workload_snapshots(db: Session = Depends(get_db)) -> list[dict[str, Any]]:
    return [
        to_dict(item)
        for item in db.query(WorkloadSnapshot).order_by(WorkloadSnapshot.created_at.desc()).all()
    ]


def remove_snapshot_file(snapshot: WorkloadSnapshot) -> None:
    path = Path(snapshot.file_path)
    if not path.exists():
        return
    snapshot_root = settings.snapshot_dir.resolve()
    resolved = path.resolve()
    if snapshot_root != resolved and snapshot_root not in resolved.parents:
        raise HTTPException(status_code=409, detail=f"Snapshot file is outside Hub snapshot storage: {path}")
    if resolved.parent.name == snapshot.snapshot_id and resolved.parent.parent.resolve() == snapshot_root:
        shutil.rmtree(resolved.parent)
    else:
        resolved.unlink(missing_ok=True)


@app.delete("/api/workload-snapshots/{snapshot_id}")
def delete_workload_snapshot(snapshot_id: str, db: Session = Depends(get_db)) -> dict[str, Any]:
    snapshot = db.get(WorkloadSnapshot, snapshot_id)
    if not snapshot:
        raise HTTPException(status_code=404, detail="Snapshot not found")
    remove_snapshot_file(snapshot)
    db.delete(snapshot)
    db.commit()
    return {"status": "deleted", "snapshot_id": snapshot_id}


@app.post("/api/workload-snapshots/delete")
def delete_workload_snapshots(payload: SnapshotDeleteRequest, db: Session = Depends(get_db)) -> dict[str, Any]:
    deleted = []
    for snapshot_id in payload.snapshot_ids:
        snapshot = db.get(WorkloadSnapshot, snapshot_id)
        if not snapshot:
            continue
        remove_snapshot_file(snapshot)
        db.delete(snapshot)
        deleted.append(snapshot_id)
    db.commit()
    return {"status": "deleted", "snapshot_ids": deleted, "count": len(deleted)}


@app.get("/api/workload-snapshots/{snapshot_id}/download")
def download_workload_snapshot(snapshot_id: str, db: Session = Depends(get_db)) -> FileResponse:
    snapshot = db.get(WorkloadSnapshot, snapshot_id)
    if not snapshot:
        raise HTTPException(status_code=404, detail="Snapshot not found")
    path = Path(snapshot.file_path)
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Snapshot file not found")
    return FileResponse(path, media_type="application/zip", filename=path.name)


@app.post("/api/workload-snapshots/{snapshot_id}/rollback")
def rollback_workload_snapshot(
    snapshot_id: str,
    payload: WorkloadRollbackRequest,
    request: Request,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    snapshot = db.get(WorkloadSnapshot, snapshot_id)
    if not snapshot:
        raise HTTPException(status_code=404, detail="Snapshot not found")
    path = Path(snapshot.file_path)
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Snapshot file not found")
    workload = db.get(Workload, snapshot.workload_id)
    if not workload:
        raise HTTPException(status_code=404, detail="Current workload record not found")
    node = db.get(EdgeNode, snapshot.node_id)
    if not node:
        raise HTTPException(status_code=404, detail="Edge node not found")

    pre_snapshot = None
    if payload.create_pre_snapshot:
        pre_snapshot = snapshot_workload(
            workload.workload_id,
            WorkloadSnapshotRequest(reason=f"pre-rollback:{snapshot_id}"),
            db,
        )

    result = call_edge_post(
        node,
        "/workloads/restore-snapshot",
        {
            "slug": workload.slug,
            "snapshot_url": str(request.url_for("download_workload_snapshot", snapshot_id=snapshot_id)),
            "checksum_sha256": snapshot.checksum_sha256,
            "filename": Path(snapshot.file_path).name,
            "runtime_type": (workload.desired_state or {}).get("runtime_type"),
            "start_after_restore": payload.start_after_restore,
        },
    )
    workload.actual_state = result
    workload.drift_status = "in_sync"
    workload.updated_at = utcnow()
    workload.desired_state = (workload.desired_state or {}) | {
        "status": "restored",
        "restored_from_snapshot_id": snapshot_id,
        "restored_at": utcnow().isoformat(),
    }
    db.commit()
    return {"status": "rolled_back", "snapshot": to_dict(snapshot), "pre_snapshot": pre_snapshot, "edge_result": result}


@app.post("/api/containers/deploy")
def deploy_container(payload: ContainerDeployRequest, request: Request, db: Session = Depends(get_db)) -> dict[str, Any]:
    node = db.get(EdgeNode, payload.node_id)
    if not node:
        raise HTTPException(status_code=404, detail="Node not found")
    artifact = db.get(HubArtifact, payload.artifact_id)
    if not artifact or not artifact.file_path:
        raise HTTPException(status_code=404, detail="Hub artifact not found")

    image_refs = artifact_image_refs(artifact)
    if not image_refs:
        raise HTTPException(status_code=409, detail="Hub artifact does not contain a container image")
    if node.platform_key and artifact_platform(artifact) not in {"unknown", node.platform_key}:
        raise HTTPException(status_code=409, detail=f"Image platform {artifact_platform(artifact)} does not match Edge platform {node.platform_key}")

    slug = safe_workload_slug(payload.container_name)
    existing = (
        db.query(Workload)
        .filter(Workload.node_id == payload.node_id, Workload.slug == slug)
        .first()
    )
    if existing and not payload.force:
        raise HTTPException(status_code=409, detail="Managed container already exists. Use force to replace it and keep data.")

    requested_ports: set[tuple[int, str]] = set()
    for requested_port in payload.ports:
        protocol = (requested_port.protocol or "tcp").lower()
        if protocol not in {"tcp", "udp"}:
            raise HTTPException(status_code=400, detail="Port protocol must be tcp or udp")
        key = (requested_port.host_port, protocol)
        if key in requested_ports:
            raise HTTPException(status_code=400, detail=f"Duplicate host port in request: {requested_port.host_port}/{protocol}")
        requested_ports.add(key)

    for workload in db.query(Workload).filter(Workload.node_id == payload.node_id).all():
        if existing and workload.workload_id == existing.workload_id:
            continue
        desired = workload.desired_state or {}
        for existing_port in desired.get("ports") or []:
            for requested_port in payload.ports:
                existing_protocol = (existing_port.get("protocol") or "tcp").lower()
                requested_protocol = (requested_port.protocol or "tcp").lower()
                if existing_port.get("host_port") == requested_port.host_port and existing_protocol == requested_protocol:
                    raise HTTPException(status_code=409, detail=f"Host port {requested_port.host_port}/{requested_protocol} is already used by {workload.name}")

    images = call_edge_get(node, "/images")
    if not edge_has_image(images, image_refs[0]):
        call_edge_post(
            node,
            "/runtime/load-image",
            {
                "artifact_url": str(request.url_for("download_artifact", artifact_id=artifact.artifact_id)),
                "checksum_sha256": artifact.checksum_sha256,
                "filename": artifact.filename or f"{artifact.artifact_id}.zip",
                "runtime_type": payload.runtime_type,
            },
        )

    desired = {
        "artifact_id": payload.artifact_id,
        "image": image_refs[0],
        "platform": artifact_platform(artifact),
        "runtime_type": payload.runtime_type,
        "container_name": slug,
        "display_name": payload.container_name,
        "ports": [item.model_dump() for item in payload.ports],
        "host_data_path": payload.host_data_path,
        "environment": payload.environment,
        "restart_policy": payload.restart_policy,
        "start_after_deploy": payload.start_after_deploy,
        "status": "deploying",
    }
    workload = existing or Workload(
        workload_id=uuid.uuid4().hex,
        slot_id=ensure_default_slot(db),
        node_id=payload.node_id,
        name=payload.container_name,
        slug=slug,
        workload_type=payload.workload_type,
        drift_status="deploying",
    )
    workload.name = payload.container_name
    workload.workload_type = payload.workload_type
    workload.desired_state = desired
    workload.updated_at = utcnow()
    if not existing:
        db.add(workload)
    db.flush()

    compose_yaml = generate_compose_yaml(workload, artifact)
    try:
        result = call_edge_post(
            node,
            "/workloads/deploy-compose",
            {
                "slug": workload.slug,
                "workload_type": workload.workload_type,
                "compose_yaml": compose_yaml,
                "runtime_type": payload.runtime_type,
                "start_after_deploy": payload.start_after_deploy,
                "force": payload.force,
            },
        )
    except HTTPException as exc:
        workload.desired_state = desired | {"compose_yaml": compose_yaml, "status": "failed", "error": str(exc.detail)}
        workload.drift_status = "failed"
        workload.updated_at = utcnow()
        db.commit()
        raise

    workload.desired_state = desired | {"compose_yaml": compose_yaml, "status": "deployed", "deployed_at": utcnow().isoformat()}
    workload.actual_state = result
    workload.root_path = result.get("root_path")
    workload.drift_status = "in_sync"
    workload.updated_at = utcnow()
    db.commit()
    return to_dict(workload)


@app.post("/api/edge-nodes/{node_id}/containers/start")
def start_container(node_id: str, payload: ContainerAction, db: Session = Depends(get_db)) -> dict[str, Any]:
    return call_edge_container_action(db, node_id, payload.container_name, "start")


@app.post("/api/edge-nodes/{node_id}/containers/stop")
def stop_container(node_id: str, payload: ContainerAction, db: Session = Depends(get_db)) -> dict[str, Any]:
    return call_edge_container_action(db, node_id, payload.container_name, "stop")


@app.post("/api/edge-nodes/{node_id}/containers/restart")
def restart_container(node_id: str, payload: ContainerAction, db: Session = Depends(get_db)) -> dict[str, Any]:
    return call_edge_container_action(db, node_id, payload.container_name, "restart")


def call_edge_container_action(db: Session, node_id: str, container_name: str, action: str) -> dict[str, Any]:
    node = db.get(EdgeNode, node_id)
    if not node:
        raise HTTPException(status_code=404, detail="Node not found")
    try:
        response = httpx.post(
            f"{node.edge_api_url}/containers/{container_name}/{action}",
            headers=edge_headers(node),
            timeout=settings.request_timeout_seconds,
        )
        response.raise_for_status()
        return response.json()
    except httpx.HTTPStatusError as exc:
        try:
            detail = exc.response.json().get("detail", exc.response.text)
        except json.JSONDecodeError:
            detail = exc.response.text
        raise HTTPException(status_code=exc.response.status_code, detail=detail) from exc
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=502, detail=f"Edge command failed: {exc}") from exc


@app.get("/api/edge-images")
def list_all_edge_images(db: Session = Depends(get_db)) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    nodes = db.query(EdgeNode).all()
    for node in nodes:
        try:
            payload = call_edge_get(node, "/images")
            for image in payload.get("images", []):
                rows.append(
                    {
                        "node_id": node.node_id,
                        "node_name": node.node_name,
                        "image": image,
                    }
                )
        except HTTPException as exc:
            rows.append(
                {
                    "node_id": node.node_id,
                    "node_name": node.node_name,
                    "error": exc.detail,
                }
            )
    return rows


@app.post("/api/edge-nodes/{node_id}/images/remove")
def remove_edge_image(node_id: str, payload: EdgeImageRemoveRequest, db: Session = Depends(get_db)) -> dict[str, Any]:
    node = db.get(EdgeNode, node_id)
    if not node:
        raise HTTPException(status_code=404, detail="Node not found")
    return call_edge_post(node, "/images/remove", payload.model_dump())


@app.post("/api/artifact-jobs")
def request_artifact_job(payload: ArtifactJobRequest, db: Session = Depends(get_db)) -> dict[str, Any]:
    images = list(payload.container_images)
    if payload.image_name:
        images.append(normalize_image_name(payload.image_name))
    if not images and not payload.pip_packages:
        raise HTTPException(status_code=400, detail="Provide at least one image or package")
    job_name = payload.job_name or images[0].replace("/", "_").replace(":", "_")
    try:
        response = httpx.post(
            f"{artifact_server_url(db)}/artifacts/jobs",
            json={
                "job_name": job_name,
                "container_images": images,
                "pip_packages": payload.pip_packages,
                "platform": payload.platform,
                "available_platforms": payload.available_platforms,
                "notes": payload.notes,
            },
            timeout=settings.request_timeout_seconds,
        )
        response.raise_for_status()
        result = response.json()
        job_id = result.get("job_id")
        if job_id:
            _auto_import_jobs.add(job_id)
            threading.Thread(target=auto_import_job_when_ready, args=(job_id,), daemon=True).start()
        return result | {"hub_auto_import": bool(job_id), "requested_images": images}
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=502, detail=f"Artifact Server request failed: {exc}") from exc


@app.post("/api/images/platforms")
def query_image_platforms(payload: ImagePlatformRequest, db: Session = Depends(get_db)) -> dict[str, Any]:
    image = normalize_image_name(payload.image_name)
    try:
        response = httpx.post(
            f"{artifact_server_url(db)}/images/platforms",
            json={"image": image},
            timeout=None,
        )
        response.raise_for_status()
        result = response.json()
        result["image"] = image
        return result
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=502, detail=f"Artifact Server platform query failed: {exc}") from exc


def normalize_image_name(image: str) -> str:
    value = image.strip()
    if not value:
        raise HTTPException(status_code=400, detail="Image name is required")
    aliases = {
        "node-red": "docker.io/nodered/node-red:latest",
        "nodered": "docker.io/nodered/node-red:latest",
        "node-red:latest": "docker.io/nodered/node-red:latest",
        "nodered:latest": "docker.io/nodered/node-red:latest",
    }
    if value.lower() in aliases:
        return aliases[value.lower()]
    first = value.split("/", 1)[0]
    has_registry = "." in first or ":" in first or first == "localhost"
    if has_registry:
        normalized = value
    elif "/" in value:
        normalized = f"docker.io/{value}"
    else:
        normalized = f"docker.io/library/{value}"
    if ":" not in normalized.rsplit("/", 1)[-1]:
        normalized = f"{normalized}:latest"
    return normalized


@app.get("/api/artifact-jobs")
def list_artifact_jobs(db: Session = Depends(get_db)) -> list[dict[str, Any]]:
    try:
        response = httpx.get(
            f"{artifact_server_url(db)}/artifacts/jobs",
            timeout=settings.request_timeout_seconds,
        )
        response.raise_for_status()
        return response.json()
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=502, detail=f"Artifact Server request failed: {exc}") from exc


@app.get("/api/artifact-server/inventory")
def get_artifact_server_inventory(db: Session = Depends(get_db)) -> dict[str, Any]:
    try:
        response = httpx.get(
            f"{artifact_server_url(db)}/artifacts/inventory",
            timeout=settings.request_timeout_seconds,
        )
        response.raise_for_status()
        return response.json()
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=502, detail=f"Artifact Server inventory failed: {exc}") from exc


@app.post("/api/artifact-server/inventory/scan-incoming")
def scan_artifact_server_incoming(db: Session = Depends(get_db)) -> dict[str, Any]:
    try:
        response = httpx.post(
            f"{artifact_server_url(db)}/artifacts/inventory/scan-incoming",
            timeout=None,
        )
        response.raise_for_status()
        return response.json()
    except httpx.HTTPStatusError as exc:
        raise HTTPException(status_code=exc.response.status_code, detail=exc.response.text) from exc
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=502, detail=f"Artifact Server incoming scan failed: {exc}") from exc


@app.delete("/api/artifact-server/inventory/{kind}/{name}", status_code=204)
def delete_artifact_server_inventory_item(kind: str, name: str, db: Session = Depends(get_db)) -> None:
    try:
        response = httpx.delete(
            f"{artifact_server_url(db)}/artifacts/inventory/{kind}/{name}",
            timeout=settings.request_timeout_seconds,
        )
        response.raise_for_status()
    except httpx.HTTPStatusError as exc:
        raise HTTPException(status_code=exc.response.status_code, detail=exc.response.text) from exc
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=502, detail=f"Artifact Server storage delete failed: {exc}") from exc


@app.get("/api/artifact-jobs/{job_id}")
def get_artifact_job(job_id: str, db: Session = Depends(get_db)) -> dict[str, Any]:
    try:
        response = httpx.get(
            f"{artifact_server_url(db)}/artifacts/jobs/{job_id}",
            timeout=settings.request_timeout_seconds,
        )
        response.raise_for_status()
        return response.json()
    except httpx.HTTPStatusError as exc:
        raise HTTPException(status_code=exc.response.status_code, detail=exc.response.text) from exc
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=502, detail=f"Artifact Server request failed: {exc}") from exc


@app.post("/api/artifact-jobs/{job_id}/retry")
def retry_artifact_job(job_id: str, db: Session = Depends(get_db)) -> dict[str, Any]:
    try:
        response = httpx.post(
            f"{artifact_server_url(db)}/artifacts/jobs/{job_id}/retry",
            timeout=settings.request_timeout_seconds,
        )
        response.raise_for_status()
        result = response.json()
        new_job_id = result.get("job_id")
        if new_job_id:
            _auto_import_jobs.add(new_job_id)
            threading.Thread(target=auto_import_job_when_ready, args=(new_job_id,), daemon=True).start()
        return result
    except httpx.HTTPStatusError as exc:
        raise HTTPException(status_code=exc.response.status_code, detail=exc.response.text) from exc
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=502, detail=f"Artifact Server retry failed: {exc}") from exc


@app.post("/api/artifact-jobs/{job_id}/import")
def import_artifact_job(job_id: str, db: Session = Depends(get_db)) -> dict[str, Any]:
    blocked = db.get(HubArtifactImportBlock, job_id)
    if blocked:
        db.delete(blocked)
        db.commit()
    job = get_artifact_job(job_id, db)
    return import_completed_artifact_job(db, job)


def import_completed_artifact_job(db: Session, job: dict[str, Any]) -> dict[str, Any]:
    job_id = job["job_id"]
    if job.get("status") != "completed":
        raise HTTPException(status_code=409, detail="Artifact job is not completed yet")
    if db.get(HubArtifactImportBlock, job_id):
        raise HTTPException(status_code=409, detail="Artifact job import is blocked in Hub")

    with _hub_import_lock:
        return _import_completed_artifact_job_locked(db, job)


def _import_completed_artifact_job_locked(db: Session, job: dict[str, Any]) -> dict[str, Any]:
    job_id = job["job_id"]

    existing = (
        db.query(HubArtifact)
        .filter(HubArtifact.source_job_id == job_id)
        .order_by(HubArtifact.created_at.desc())
        .first()
    )
    if existing:
        return to_dict(existing)

    artifact_id = uuid.uuid4().hex
    artifact_dir = settings.artifact_cache_dir / artifact_id
    artifact_dir.mkdir(parents=True, exist_ok=True)
    filename = Path(job.get("bundle_file") or f"{job_id}.zip").name
    if not filename.endswith(".zip"):
        filename = f"{job_id}.zip"
    target = artifact_dir / filename
    try:
        with httpx.stream(
            "GET",
            f"{artifact_server_url(db)}/artifacts/jobs/{job_id}/download",
            timeout=None,
        ) as response:
            response.raise_for_status()
            with target.open("wb") as fh:
                for chunk in response.iter_bytes():
                    fh.write(chunk)
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=502, detail=f"Artifact import failed: {exc}") from exc

    artifact = HubArtifact(
        artifact_id=artifact_id,
        artifact_type="artifact_bundle",
        name=job.get("job_name") or job_id,
        source_job_id=job_id,
        filename=target.name,
        file_path=str(target),
        file_size=target.stat().st_size,
        checksum_sha256=sha256_file(target),
        metadata_json={"artifact_job": job},
        status="cached",
    )
    db.add(artifact)
    db.commit()
    return to_dict(artifact)


def auto_import_job_when_ready(job_id: str) -> None:
    for _attempt in range(720):
        time.sleep(5)
        db = SessionLocal()
        try:
            job = get_artifact_job(job_id, db)
            if job.get("status") == "completed":
                import_completed_artifact_job(db, job)
                _auto_import_jobs.discard(job_id)
                return
            if job.get("status") == "failed":
                _auto_import_jobs.discard(job_id)
                return
        except Exception:
            pass
        finally:
            db.close()
    _auto_import_jobs.discard(job_id)


def auto_import_completed_jobs_loop() -> None:
    while True:
        time.sleep(10)
        db = SessionLocal()
        try:
            for job_id in list(_auto_import_jobs):
                existing = db.query(HubArtifact).filter(HubArtifact.source_job_id == job_id).first()
                if existing or db.get(HubArtifactImportBlock, job_id):
                    _auto_import_jobs.discard(job_id)
                    continue
                try:
                    job = get_artifact_job(job_id, db)
                    if job.get("status") == "completed":
                        import_completed_artifact_job(db, job)
                        _auto_import_jobs.discard(job_id)
                    elif job.get("status") == "failed":
                        _auto_import_jobs.discard(job_id)
                except Exception:
                    db.rollback()
        finally:
            db.close()


@app.delete("/api/artifact-jobs/{job_id}", status_code=204)
def delete_artifact_job(job_id: str, db: Session = Depends(get_db)) -> None:
    try:
        response = httpx.delete(
            f"{artifact_server_url(db)}/artifacts/jobs/{job_id}",
            timeout=settings.request_timeout_seconds,
        )
        response.raise_for_status()
    except httpx.HTTPStatusError as exc:
        raise HTTPException(status_code=exc.response.status_code, detail=exc.response.text) from exc
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=502, detail=f"Artifact Server delete failed: {exc}") from exc


@app.get("/api/artifacts")
def list_artifacts(db: Session = Depends(get_db)) -> list[dict[str, Any]]:
    return [to_dict(item) for item in db.query(HubArtifact).all()]


@app.post("/api/artifacts/register")
def register_artifact(payload: ArtifactRegister, db: Session = Depends(get_db)) -> dict[str, Any]:
    artifact = HubArtifact(
        artifact_id=uuid.uuid4().hex,
        artifact_type=payload.artifact_type,
        name=payload.name,
        source_job_id=payload.source_job_id,
        metadata_json=payload.metadata,
    )
    db.add(artifact)
    db.commit()
    return to_dict(artifact)


@app.post("/api/artifacts/{artifact_id}/upload")
async def upload_artifact(
    artifact_id: str,
    request: Request,
    x_filename: str | None = Header(default=None),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    artifact = db.get(HubArtifact, artifact_id)
    if not artifact:
        raise HTTPException(status_code=404, detail="Artifact not found")
    artifact_dir = settings.artifact_cache_dir / artifact_id
    artifact_dir.mkdir(parents=True, exist_ok=True)
    target = artifact_dir / Path(x_filename or "artifact.bin").name
    with target.open("wb") as fh:
        async for chunk in request.stream():
            fh.write(chunk)
    artifact.filename = target.name
    artifact.file_path = str(target)
    artifact.file_size = target.stat().st_size
    artifact.checksum_sha256 = sha256_file(target)
    artifact.status = "cached"
    db.commit()
    return to_dict(artifact)


@app.get("/api/artifacts/{artifact_id}/download")
def download_artifact(artifact_id: str, db: Session = Depends(get_db)) -> FileResponse:
    artifact = db.get(HubArtifact, artifact_id)
    if not artifact or not artifact.file_path:
        raise HTTPException(status_code=404, detail="Artifact file not found")
    path = Path(artifact.file_path)
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Artifact file not found")
    return FileResponse(path, filename=artifact.filename)


def artifact_image_refs(artifact: HubArtifact) -> list[str]:
    metadata = artifact.metadata_json or {}
    job = metadata.get("artifact_job") or {}
    manifest = job.get("manifest_json") or {}
    return [
        item.get("image")
        for item in manifest.get("container_images", [])
        if item.get("image")
    ]


def edge_has_image(images_payload: dict[str, Any], image_ref: str) -> bool:
    expected_name, _, expected_tag = image_ref.rpartition(":")
    expected_tag = expected_tag or "latest"
    for image in images_payload.get("images", []):
        repo = image.get("Repository") or image.get("repository")
        tag = image.get("Tag") or image.get("tag")
        if repo and tag and f"{repo}:{tag}" == f"{expected_name}:{expected_tag}":
            return True
        names = image.get("Names")
        if isinstance(names, list) and image_ref in names:
            return True
    return False


@app.post("/api/artifacts/{artifact_id}/deploy-to-edge")
def deploy_artifact_to_edge(
    artifact_id: str,
    payload: ArtifactDeployRequest,
    request: Request,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    artifact = db.get(HubArtifact, artifact_id)
    if not artifact or not artifact.file_path:
        raise HTTPException(status_code=404, detail="Artifact file not found")
    node = db.get(EdgeNode, payload.node_id)
    if not node:
        raise HTTPException(status_code=404, detail="Node not found")

    image_refs = artifact_image_refs(artifact)
    images = call_edge_get(node, "/images")
    existing = [image for image in image_refs if edge_has_image(images, image)]
    if existing and not payload.force:
        raise HTTPException(
            status_code=409,
            detail={
                "message": "Edge already has this image. Use force to deploy anyway.",
                "existing_images": existing,
            },
        )

    result = call_edge_post(
        node,
        "/runtime/load-image",
        {
            "artifact_url": str(request.url_for("download_artifact", artifact_id=artifact_id)),
            "checksum_sha256": artifact.checksum_sha256,
            "filename": artifact.filename or f"{artifact.artifact_id}.zip",
        },
    )
    return {"status": "sent", "artifact_id": artifact_id, "node_id": payload.node_id, "result": result}


@app.delete("/api/artifacts/{artifact_id}", status_code=204)
def delete_hub_artifact(artifact_id: str, db: Session = Depends(get_db)) -> None:
    artifact = db.get(HubArtifact, artifact_id)
    if not artifact:
        raise HTTPException(status_code=404, detail="Artifact not found")
    artifact_dir = settings.artifact_cache_dir / artifact_id
    file_path = Path(artifact.file_path) if artifact.file_path else None
    source_job_id = artifact.source_job_id
    db.delete(artifact)
    if source_job_id:
        db.merge(HubArtifactImportBlock(source_job_id=source_job_id, reason="Deleted from Hub Storage"))
        _auto_import_jobs.discard(source_job_id)
    db.commit()
    if artifact_dir.exists():
        shutil.rmtree(artifact_dir)
    elif file_path and file_path.exists():
        file_path.unlink()


@app.post("/api/artifacts/cleanup-duplicates")
def cleanup_duplicate_hub_artifacts(db: Session = Depends(get_db)) -> dict[str, Any]:
    removed: list[str] = []
    source_ids = [
        row[0]
        for row in db.query(HubArtifact.source_job_id)
        .filter(HubArtifact.source_job_id.isnot(None))
        .distinct()
        .all()
    ]
    for source_job_id in source_ids:
        artifacts = (
            db.query(HubArtifact)
            .filter(HubArtifact.source_job_id == source_job_id)
            .order_by(HubArtifact.created_at.asc())
            .all()
        )
        for artifact in artifacts[1:]:
            artifact_dir = settings.artifact_cache_dir / artifact.artifact_id
            file_path = Path(artifact.file_path) if artifact.file_path else None
            removed.append(artifact.artifact_id)
            db.delete(artifact)
            if artifact_dir.exists():
                shutil.rmtree(artifact_dir)
            elif file_path and file_path.exists():
                file_path.unlink()
    db.commit()
    return {"removed": removed, "count": len(removed)}


@app.post("/api/deployments")
def create_deployment(payload: DeploymentCreate, db: Session = Depends(get_db)) -> dict[str, Any]:
    deployment = Deployment(deployment_id=uuid.uuid4().hex, **payload.model_dump())
    db.add(deployment)
    db.commit()
    return to_dict(deployment)


@app.get("/api/deployments")
def list_deployments(db: Session = Depends(get_db)) -> list[dict[str, Any]]:
    return [to_dict(item) for item in db.query(Deployment).all()]
