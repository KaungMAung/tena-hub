const state = {
  nodes: [],
  slots: [],
  workloads: [],
  artifacts: [],
  artifactJobs: [],
  artifactInventory: null,
  edgeImages: [],
  edgeLive: [],
  deployments: [],
  snapshots: [],
  flowPackages: [],
  imports: {},
  deletes: {},
  deploys: {},
  busy: {},
  collapsedEdges: {},
  selectedSnapshots: {},
  selectedEdgeNodeId: null,
  selectedNodeId: null,
  selectedNodeLive: null,
  loadingNodeLive: false,
  vitalHistory: {},
  selectedArtifactId: null,
  selectedNodeRedUrl: null,
  selectedNodeRedTitle: null,
  selectedNodeRedWorkloadId: null,
  selectedFlowWorkloadId: null,
  selectedWorkloadFlows: null,
  loadingFlowWorkloadId: null,
  expandedFlowPackages: {},
  expandedNodeRedContainers: {},
  flowDeployResults: {},
  flowCompatibility: {},
  activeFlowTab: "flow-library",
  activeArtifactTab: "artifact-request",
  requestedImagePlatforms: [],
  normalizedRequestImage: null,
  containerStatusFilter: "all",
  currentView: "dashboard",
  sidebarCollapsed: localStorage.getItem("tenaSidebarCollapsed") === "true",
};

const titles = {
  dashboard: ["Dashboard", "Hub-owned view of nodes, containers, artifacts, and flow packages."],
  nodes: ["Edge Nodes", "Configure, validate, block, and reconnect Edge agents."],
  containers: ["Containers", "Deploy and manage Edge containers and compose workloads."],
  flows: ["Flows", "Manage Node-RED flow packages and deployments."],
  artifacts: ["Artifacts", "Request Artifact Server jobs and track Hub-local cache records."],
  deployments: ["Deployments", "Record deployments and run controlled Edge actions."],
  settings: ["Settings", "Configure Hub connections and plant-local service URLs."],
};

const viewPaths = {
  dashboard: "/dashboard",
  nodes: "/nodes",
  containers: "/containers",
  flows: "/flows",
  artifacts: "/artifacts",
  settings: "/settings",
};

const pathViews = {
  "/": "dashboard",
  "/dashboard": "dashboard",
  "/nodes": "nodes",
  "/edge-nodes": "nodes",
  "/containers": "containers",
  "/flows": "flows",
  "/artifacts": "artifacts",
  "/artifact": "artifacts",
  "/settings": "settings",
};

document.querySelectorAll(".nav").forEach((button) => {
  button.addEventListener("click", () => showView(button.dataset.view));
});
document.querySelectorAll(".subtab").forEach((button) => {
  button.addEventListener("click", () => showArtifactTab(button.dataset.artifactTab));
});
document.querySelectorAll("[data-flow-tab]").forEach((button) => {
  button.addEventListener("click", () => showFlowTab(button.dataset.flowTab));
});
document.querySelectorAll("[data-dashboard-link]").forEach((button) => {
  button.addEventListener("click", () => showView(button.dataset.dashboardLink));
});
document.getElementById("refresh").addEventListener("click", () => loadAll({ manual: true }));
document.getElementById("sidebar-toggle").addEventListener("click", toggleSidebar);
document.getElementById("query-platforms").addEventListener("click", queryImagePlatforms);
document.getElementById("scan-incoming-images").addEventListener("click", scanIncomingImages);
document.getElementById("cancel-node-form").addEventListener("click", () => {
  document.getElementById("node-form").classList.add("hidden");
  clearSelectedEdgeNode();
});
document.getElementById("show-container-deploy-form").addEventListener("click", () => {
  document.getElementById("container-deploy-form").classList.remove("hidden");
});
document.getElementById("cancel-container-deploy-form").addEventListener("click", () => {
  document.getElementById("container-deploy-form").classList.add("hidden");
});
document.getElementById("deploy-container-node").addEventListener("change", () => {
  updateDeployContainerRuntime();
  updateDeployContainerArtifacts();
});
document.getElementById("deploy-container-artifact").addEventListener("change", applyPortDefaults);
document.querySelector('#container-deploy-form [name="workload_type"]').addEventListener("change", applyPortDefaults);
document.getElementById("add-port-row").addEventListener("click", () => addPortRow());
document.getElementById("close-command-log").addEventListener("click", () => {
  document.getElementById("command-log-modal").classList.add("hidden");
});
document.getElementById("container-filter").addEventListener("input", renderContainersByEdge);
document.querySelectorAll("[data-container-status-filter]").forEach((button) => {
  button.addEventListener("click", () => {
    state.containerStatusFilter = button.dataset.containerStatusFilter;
    renderContainersByEdge();
  });
});

function showView(name, options = {}) {
  if (!titles[name]) name = "dashboard";
  state.currentView = name;
  document.querySelectorAll(".nav").forEach((item) => item.classList.toggle("active", item.dataset.view === name));
  document.querySelectorAll(".view").forEach((item) => item.classList.toggle("active", item.id === name));
  document.getElementById("page-title").textContent = titles[name][0];
  document.getElementById("page-subtitle").textContent = titles[name][1];
  const targetPath = viewPaths[name] || "/";
  if (options.push !== false && window.location.pathname !== targetPath) {
    history.pushState({ view: name }, "", targetPath);
  }
}

window.addEventListener("popstate", () => showView(pathViews[window.location.pathname] || "dashboard", { push: false }));

function applySidebarState() {
  document.body.classList.toggle("sidebar-collapsed", state.sidebarCollapsed);
  const toggle = document.getElementById("sidebar-toggle");
  toggle.textContent = state.sidebarCollapsed ? ">" : "<";
  toggle.title = state.sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar";
  toggle.setAttribute("aria-expanded", String(!state.sidebarCollapsed));
}

function toggleSidebar() {
  state.sidebarCollapsed = !state.sidebarCollapsed;
  localStorage.setItem("tenaSidebarCollapsed", String(state.sidebarCollapsed));
  applySidebarState();
}

setInterval(() => {
  if (state.currentView === "settings") return;
  if (state.selectedNodeRedWorkloadId) return;
  loadAll();
}, 8000);

setInterval(updateHeaderClock, 1000);

setInterval(() => {
  if (state.currentView !== "nodes" || !state.selectedNodeId || state.loadingNodeLive) return;
  refreshSelectedNodeLive();
}, 5000);

function showArtifactTab(name) {
  state.activeArtifactTab = name || "artifact-request";
  document.querySelectorAll("[data-artifact-tab]").forEach((item) => item.classList.toggle("active", item.dataset.artifactTab === state.activeArtifactTab));
  document.querySelectorAll(".artifact-tab-panel").forEach((item) => item.classList.toggle("active", item.id === state.activeArtifactTab));
  document.getElementById("artifact-images")?.classList.add("active");
}

function showFlowTab(name) {
  state.activeFlowTab = name || "flow-library";
  document.querySelectorAll("[data-flow-tab]").forEach((item) => item.classList.toggle("active", item.dataset.flowTab === state.activeFlowTab));
  document.querySelectorAll(".flow-tab-panel").forEach((item) => item.classList.toggle("active", item.id === state.activeFlowTab));
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options,
  });
  if (!response.ok) {
    let detail = response.statusText;
    try {
      const body = await response.json();
      detail = body.detail || JSON.stringify(body);
    } catch {}
    const error = new Error(typeof detail === "string" ? detail : JSON.stringify(detail));
    error.detail = detail;
    throw error;
  }
  if (response.status === 204) return null;
  return response.json();
}

function message(text, error = false) {
  const box = document.getElementById("message");
  box.textContent = text;
  box.classList.toggle("error", error);
  box.classList.toggle("success", !error);
  box.classList.remove("hidden");
  clearTimeout(box.hideTimer);
  box.hideTimer = setTimeout(() => box.classList.add("hidden"), error ? 8000 : 5000);
}

function beginBusy(key, text = "Working...") {
  state.busy[key] = text;
  updateActivityIndicator();
}

function endBusy(key) {
  delete state.busy[key];
  updateActivityIndicator();
}

function updateActivityIndicator() {
  const indicator = document.getElementById("activity-indicator");
  const refresh = document.getElementById("refresh");
  const active = Object.values(state.busy);
  indicator.textContent = active[active.length - 1] || "Working...";
  indicator.classList.toggle("hidden", active.length === 0);
  refresh.disabled = Boolean(state.busy.refresh);
  refresh.textContent = state.busy.refresh ? "Refreshing..." : "Refresh";
}

function updateHeaderClock() {
  const target = document.getElementById("header-clock");
  if (!target) return;
  target.textContent = new Intl.DateTimeFormat("en-SG", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
    timeZone: "Asia/Singapore",
  }).format(new Date());
}

function setHubStatus(status, text) {
  const target = document.getElementById("hub-status");
  if (!target) return;
  target.textContent = text;
  target.className = `status-pill ${status}`;
}

function setButtonBusy(button, text) {
  if (!button) return () => {};
  const previous = button.textContent;
  button.disabled = true;
  button.textContent = text;
  return () => {
    button.disabled = false;
    button.textContent = previous;
  };
}

function setFormBusy(form, busy, submitText = "Working...") {
  if (!form) return;
  form.querySelectorAll("input, select, textarea, button").forEach((item) => {
    item.disabled = busy;
  });
  const submit = form.querySelector('button[type="submit"]');
  if (!submit) return;
  if (busy) {
    submit.dataset.label = submit.textContent;
    submit.textContent = submitText;
  } else {
    submit.textContent = submit.dataset.label || submit.textContent;
    delete submit.dataset.label;
  }
}

function openCommandLog(title) {
  document.getElementById("command-log-title").textContent = title;
  document.getElementById("command-log-status").textContent = "Running...";
  document.getElementById("command-log-body").textContent = `[${new Date().toLocaleTimeString()}] ${title}\n`;
  document.getElementById("command-log-modal").classList.remove("hidden");
}

function appendCommandLog(label, value = null) {
  const body = document.getElementById("command-log-body");
  const text = value === null
    ? label
    : `${label}\n${typeof value === "string" ? value : JSON.stringify(value, null, 2)}`;
  body.textContent += `\n[${new Date().toLocaleTimeString()}] ${text}\n`;
  body.scrollTop = body.scrollHeight;
}

function finishCommandLog(success, value = null) {
  document.getElementById("command-log-status").textContent = success ? "Success" : "Failed";
  appendCommandLog(success ? "Completed successfully" : "Failed", value);
}

function formData(form) {
  return Object.fromEntries(new FormData(form).entries());
}

function checkboxValue(form, name) {
  return Boolean(new FormData(form).get(name));
}

function splitLines(value) {
  return String(value || "").split(/\r?\n/).map((item) => item.trim()).filter(Boolean);
}

function environmentFromText(value) {
  const result = {};
  for (const line of String(value || "").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const index = trimmed.indexOf("=");
    if (index < 1) throw new Error(`Environment line must be KEY=value: ${trimmed}`);
    result[trimmed.slice(0, index).trim()] = trimmed.slice(index + 1).trim();
  }
  return result;
}

function addPortRow(port = {}) {
  const rows = document.getElementById("port-rows");
  const row = document.createElement("div");
  row.className = "port-row";
  row.innerHTML = `
    <label>Host port<input class="port-host" type="number" min="1" max="65535" value="${escapeHtml(port.host_port || "")}" /></label>
    <label>Container port<input class="port-container" type="number" min="1" max="65535" value="${escapeHtml(port.container_port || "")}" /></label>
    <label>Protocol<select class="port-protocol"><option value="tcp">tcp</option><option value="udp">udp</option></select></label>
    <button class="secondary inline-action remove-port-row" type="button">Remove</button>
  `;
  row.querySelector(".port-protocol").value = port.protocol || "tcp";
  row.querySelector(".remove-port-row").addEventListener("click", () => row.remove());
  rows.appendChild(row);
}

function collectPortRows() {
  const ports = [];
  const seen = new Set();
  for (const row of document.querySelectorAll("#port-rows .port-row")) {
    const hostPort = row.querySelector(".port-host").value;
    const containerPort = row.querySelector(".port-container").value;
    const protocol = row.querySelector(".port-protocol").value || "tcp";
    if (!hostPort && !containerPort) continue;
    if (!hostPort || !containerPort) throw new Error("Each port row needs both host port and container port.");
    const host = Number(hostPort);
    const container = Number(containerPort);
    if (host < 1 || host > 65535 || container < 1 || container > 65535) {
      throw new Error("Ports must be between 1 and 65535.");
    }
    const key = `${host}/${protocol}`;
    if (seen.has(key)) throw new Error(`Duplicate host port in this form: ${host}/${protocol}`);
    seen.add(key);
    ports.push({ host_port: host, container_port: container, protocol });
  }
  return ports;
}

function deployImageName() {
  const artifactId = document.getElementById("deploy-container-artifact").value;
  const artifact = state.artifacts.find((item) => item.artifact_id === artifactId);
  return artifact ? hubArtifactDisplay(artifact).image.toLowerCase() : "";
}

function applyPortDefaults() {
  const rows = document.getElementById("port-rows");
  if (!rows || rows.children.length) return;
  const type = document.querySelector('#container-deploy-form [name="workload_type"]').value;
  const image = deployImageName();
  const defaults = image.includes("portainer")
    ? [
      { host_port: 9443, container_port: 9443, protocol: "tcp" },
      { host_port: 9000, container_port: 9000, protocol: "tcp" },
      { host_port: 8000, container_port: 8000, protocol: "tcp" },
    ]
    : type === "nodered" || image.includes("node-red")
      ? [{ host_port: 1880, container_port: 1880, protocol: "tcp" }]
      : [];
  for (const port of defaults) addPortRow(port);
}

function sgTime(value) {
  if (!value) return "";
  let text = String(value);
  if (/^\d{4}-\d{2}-\d{2}T/.test(text) && !/(Z|[+-]\d{2}:\d{2})$/.test(text)) {
    text = `${text}Z`;
  }
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("en-SG", {
    timeZone: "Asia/Singapore",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(date);
}

function table(containerId, columns, rows) {
  const container = document.getElementById(containerId);
  if (!rows.length) {
    container.innerHTML = `<div class="empty">No records yet.</div>`;
    return;
  }
  container.innerHTML = `
    <table class="table">
      <thead><tr>${columns.map((col) => `<th>${col.label}</th>`).join("")}</tr></thead>
      <tbody>
        ${rows.map((row) => `<tr>${columns.map((col) => `<td>${col.render(row)}</td>`).join("")}</tr>`).join("")}
      </tbody>
    </table>
  `;
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[char]);
}

function cardGrid(containerId, rows, render, emptyText = "No records yet.") {
  const container = document.getElementById(containerId);
  if (!container) return;
  if (!rows.length) {
    container.innerHTML = `<div class="empty">${emptyText}</div>`;
    return;
  }
  container.innerHTML = rows.map(render).join("");
}

function metric(value) {
  return value === undefined || value === null || value === "" ? "n/a" : escapeHtml(value);
}

function liveForNode(nodeId) {
  return state.edgeLive.find((item) => item.node_id === nodeId) || null;
}

function hostMetricsForNode(node) {
  const live = liveForNode(node.node_id);
  return live?.metrics?.host || live?.host || node.last_metrics?.host || {};
}

function percentMetric(value) {
  if (value === undefined || value === null || value === "") return "n/a";
  const number = Number(value);
  if (Number.isNaN(number)) return escapeHtml(value);
  return `${number.toFixed(number >= 10 ? 0 : 1)}%`;
}

function nodeStatus(node) {
  return String(node.status || "unknown").toLowerCase();
}

function renderDashboardMetrics() {
  const online = state.nodes.filter((node) => nodeStatus(node) === "online").length;
  const liveContainerCount = state.edgeLive.reduce((total, live) => total + (live.containers?.length || 0), 0);
  const fallbackContainerCount = state.workloads.length;
  document.getElementById("stat-nodes").textContent = state.nodes.length;
  document.getElementById("stat-online-nodes").textContent = online;
  document.getElementById("stat-artifacts").textContent = state.artifacts.length;
  document.getElementById("stat-containers").textContent = liveContainerCount || fallbackContainerCount || 0;
}

function renderDashboardNodes() {
  const container = document.getElementById("dashboard-nodes");
  if (!container) return;
  const rows = [...state.nodes]
    .sort((a, b) => String(b.last_seen || "").localeCompare(String(a.last_seen || "")))
    .slice(0, 8);
  if (!rows.length) {
    container.innerHTML = `<div class="empty">No Edge nodes registered yet. Add a node from Edge Nodes to start managing containers and flows.</div>`;
    return;
  }
  container.innerHTML = `
    <div class="dashboard-node-list">
      <div class="dashboard-node-row dashboard-node-head">
        <span>Node</span>
        <span>Status</span>
        <span>API endpoint</span>
        <span>Last seen</span>
        <span>Host vitals</span>
      </div>
      ${rows.map((node) => {
        const metrics = hostMetricsForNode(node);
        const status = nodeStatus(node);
        const cpu = metrics.cpu_percent ?? metrics.cpu?.percent;
        const memory = metrics.memory_percent ?? metrics.memory?.percent;
        const disk = metrics.disk_percent ?? metrics.disk?.percent ?? metrics.root_disk_percent;
        return `
          <button class="dashboard-node-row dashboard-node-item" data-node-card="${escapeHtml(node.node_id)}" type="button">
            <span><strong>${escapeHtml(node.node_name || node.node_id)}</strong><small>${escapeHtml(node.site || node.line || "Unassigned")}</small></span>
            <span><span class="status-pill ${status}">${escapeHtml(status)}</span></span>
            <span class="truncate">${escapeHtml(node.edge_api_url || "n/a")}</span>
            <span>${escapeHtml(sgTime(node.last_seen) || "n/a")}</span>
            <span>CPU ${percentMetric(cpu)} / MEM ${percentMetric(memory)} / DISK ${percentMetric(disk)}</span>
          </button>
        `;
      }).join("")}
    </div>
  `;
}

function optionList(items, valueKey, labelKey, placeholder = "Select") {
  return [`<option value="">${placeholder}</option>`]
    .concat(items.map((item) => `<option value="${item[valueKey]}">${item[labelKey] || item[valueKey]}</option>`))
    .join("");
}

function updateDeployContainerArtifacts() {
  const nodeSelect = document.getElementById("deploy-container-node");
  const artifactSelect = document.getElementById("deploy-container-artifact");
  if (!nodeSelect || !artifactSelect) return;
  const node = state.nodes.find((item) => item.node_id === nodeSelect.value);
  const platform = node?.platform_key;
  const previous = artifactSelect.value;
  const matches = state.artifacts.filter((artifact) => {
    const artifactPlatform = hubArtifactDisplay(artifact).platform;
    return !platform || artifactPlatform === "unknown" || artifactPlatform === platform;
  });
  artifactSelect.innerHTML = [`<option value="">${platform ? `Select image for ${platform}` : "Select Edge node first"}</option>`]
    .concat(matches.map((artifact) => {
      const display = hubArtifactDisplay(artifact);
      return `<option value="${artifact.artifact_id}">${escapeHtml(display.image)} | ${escapeHtml(display.platform)} | job: ${escapeHtml(display.job)}</option>`;
    }))
    .join("");
  if (previous && matches.some((artifact) => artifact.artifact_id === previous)) {
    artifactSelect.value = previous;
  }
  applyPortDefaults();
}

function updateDeployContainerRuntime() {
  const nodeSelect = document.getElementById("deploy-container-node");
  const runtimeSelect = document.querySelector('#container-deploy-form [name="runtime_type"]');
  if (!nodeSelect || !runtimeSelect) return;
  const node = state.nodes.find((item) => item.node_id === nodeSelect.value);
  const runtime = node?.last_metrics?.runtime?.runtime;
  if (runtime === "podman" || runtime === "docker") {
    runtimeSelect.value = runtime;
  }
}

async function loadAll(options = {}) {
  if (options.manual) beginBusy("refresh", "Refreshing Hub data...");
  try {
    await loadSettings();
    const [nodes, slots, workloads, artifacts, edgeImages, edgeLive, deployments, snapshots, flowPackages] = await Promise.all([
      api("/api/edge-nodes"),
      api("/api/logical-slots"),
      api("/api/workloads"),
      api("/api/artifacts"),
      api("/api/edge-images"),
      api("/api/edge-nodes-live"),
      api("/api/deployments"),
      api("/api/workload-snapshots"),
      api("/api/flow-packages"),
    ]);
    let artifactJobs = [];
    let artifactInventory = null;
    try {
      artifactJobs = await api("/api/artifact-jobs");
      artifactInventory = await api("/api/artifact-server/inventory");
    } catch (error) {
      message(`Artifact Server unavailable: ${error.message}`, true);
    }
    Object.assign(state, { nodes, slots, workloads, artifacts, artifactJobs, artifactInventory, edgeImages, edgeLive, deployments, snapshots, flowPackages });
    setHubStatus("online", "Hub API: online");
    await refreshSelectedFlowDetail();
    render();
  } catch (error) {
    setHubStatus("error", "Hub API: offline");
    message(error.message, true);
  } finally {
    if (options.manual) endBusy("refresh");
  }
}

async function refreshSelectedFlowDetail() {
  if (!state.selectedFlowWorkloadId) return;
  if (!state.workloads.some((workload) => workload.workload_id === state.selectedFlowWorkloadId)) {
    state.selectedFlowWorkloadId = null;
    state.selectedWorkloadFlows = null;
    return;
  }
  try {
    state.selectedWorkloadFlows = await api(`/api/workloads/${state.selectedFlowWorkloadId}/nodered/flows`);
  } catch (error) {
    state.selectedWorkloadFlows = { error: error.message, flows: [] };
  }
}

async function loadSettings() {
  const settings = await api("/api/settings");
  document.getElementById("artifact-server-url").value = settings.artifact_server_url || "";
  renderArtifactConnection(settings.artifact_server_url || "", "unknown", "Not tested yet.");
  testCurrentArtifactConnection(settings.artifact_server_url || "");
}

function renderArtifactConnection(url, status, details) {
  const urlEl = document.getElementById("artifact-current-url");
  if (!urlEl) return;
  urlEl.textContent = url || "No Artifact Server configured";
  const statusEl = document.getElementById("artifact-current-status");
  statusEl.textContent = status;
  statusEl.className = `status-pill ${status === "connected" ? "online" : status === "unavailable" ? "error" : ""}`;
  document.getElementById("artifact-current-details").textContent = details;
}

async function testCurrentArtifactConnection(url) {
  if (!url) return;
  renderArtifactConnection(url, "testing", "Testing Artifact Server connection...");
  try {
    const result = await api("/api/settings/test-artifact", {
      method: "POST",
      body: JSON.stringify({ artifact_server_url: url }),
    });
    renderArtifactConnection(url, "connected", `${result.response.service || "Artifact Server"} at ${result.url}`);
  } catch (error) {
    renderArtifactConnection(url, "unavailable", error.message);
  }
}

async function queryImagePlatforms(event) {
  const form = document.getElementById("artifact-job-form");
  const releaseButton = setButtonBusy(event?.currentTarget, "Querying...");
  const imageName = new FormData(form).get("image_name");
  if (!imageName) {
    releaseButton();
    message("Enter image name first.", true);
    return;
  }
  beginBusy("query-platforms", "Querying image platforms...");
  try {
    const result = await api("/api/images/platforms", {
      method: "POST",
      body: JSON.stringify({ image_name: imageName }),
    });
    state.requestedImagePlatforms = result.platforms || [];
    state.normalizedRequestImage = result.image;
    const select = document.getElementById("image-platform-select");
    select.innerHTML = state.requestedImagePlatforms.length
      ? state.requestedImagePlatforms.map((platform) => `<option value="${escapeHtml(platform)}">${escapeHtml(platform)}</option>`).join("")
      : `<option value="">No platforms found</option>`;
    message(`Found ${state.requestedImagePlatforms.length} platforms for ${result.image}.`);
  } catch (error) {
    message(error.message, true);
  } finally {
    endBusy("query-platforms");
    releaseButton();
  }
}

function render() {
  renderDashboardMetrics();

  const nodeOptions = optionList(state.nodes, "node_id", "node_name", "Select node");
  ["action-node", "deploy-container-node"].forEach((id) => {
    const element = document.getElementById(id);
    if (element) {
      const previous = element.value;
      element.innerHTML = nodeOptions;
      if (previous) element.value = previous;
    }
  });
  updateDeployContainerRuntime();
  updateDeployContainerArtifacts();
  document.getElementById("deployment-workload").innerHTML = optionList(state.workloads, "workload_id", "name", "Select workload");

  renderNodeCards();
  renderDashboardNodes();
  document.querySelectorAll("#dashboard-nodes [data-node-card]").forEach((card) => {
    card.addEventListener("click", () => {
      showView("nodes");
      selectNode(card.dataset.nodeCard, { toggle: false });
    });
  });

  renderContainersByEdge();
  renderSnapshots();
  renderFlowSummaryCards();
  showFlowTab(state.activeFlowTab);
  renderNodeRedFlows();
  renderHubFlowLibrary();

  renderArtifactSummaryCards();
  showArtifactTab(state.activeArtifactTab);
  renderArtifactCards();
  renderEdgeRuntimeImages();

  document.querySelectorAll("[data-delete-job]").forEach((button) => {
    button.addEventListener("click", async () => {
      if (!confirm("Delete this job from Artifact Server?")) return;
      const key = `job:${button.dataset.deleteJob}`;
      beginBusy(key, "Deleting Artifact job...");
      state.deletes[key] = true;
      render();
      try {
        await api(`/api/artifact-jobs/${button.dataset.deleteJob}`, { method: "DELETE" });
        delete state.deletes[key];
        message("Artifact Server job deleted.");
        await loadAll();
      } catch (error) {
        delete state.deletes[key];
        render();
        message(error.message, true);
      } finally {
        endBusy(key);
      }
    });
  });

  document.querySelectorAll("[data-retry-job]").forEach((button) => {
    button.addEventListener("click", async () => {
      const key = `retry:${button.dataset.retryJob}`;
      const releaseButton = setButtonBusy(button, "Retrying...");
      beginBusy(key, "Retrying Artifact job...");
      try {
        const result = await api(`/api/artifact-jobs/${button.dataset.retryJob}/retry`, { method: "POST" });
        message(`Retry queued: ${result.job_id}`);
        await loadAll();
      } catch (error) {
        message(error.message, true);
      } finally {
        endBusy(key);
        releaseButton();
      }
    });
  });

  document.querySelectorAll("[data-delete-artifact]").forEach((button) => {
    button.addEventListener("click", async () => {
      if (!confirm("Delete this cached artifact from Hub?")) return;
      const key = `artifact:${button.dataset.deleteArtifact}`;
      beginBusy(key, "Deleting Hub artifact...");
      state.deletes[key] = true;
      render();
      try {
        await api(`/api/artifacts/${button.dataset.deleteArtifact}`, { method: "DELETE" });
        delete state.deletes[key];
        message("Hub cached artifact deleted.");
        await loadAll();
      } catch (error) {
        delete state.deletes[key];
        render();
        message(error.message, true);
      } finally {
        endBusy(key);
      }
    });
  });

  cardGrid("deployments-list", state.deployments, (d) => `
    <div class="node-card nodered-container-card ${state.expandedNodeRedContainers[row.workload.workload_id] ? "expanded" : "collapsed"}">
      <h3>${escapeHtml(d.deployment_type)}</h3>
      <p><span class="status-pill ${escapeHtml(d.status)}">${escapeHtml(d.status)}</span></p>
      <p><code>${escapeHtml(d.workload_id)}</code></p>
      <p>${sgTime(d.requested_at)}</p>
    </div>
  `);
}

function renderCompactNodeCard(node) {
  return `
    <div class="node-card" data-node-card="${escapeHtml(node.node_id)}">
      <h3>${escapeHtml(node.node_name)}</h3>
      <p><span class="status-pill ${escapeHtml(node.status)}">${escapeHtml(node.status)}</span></p>
      <p>${escapeHtml(node.edge_api_url)}</p>
      <p>${sgTime(node.last_seen) || "Not seen yet"}</p>
    </div>
  `;
}

function renderNodeCards() {
  if (state.selectedEdgeNodeId && !state.nodes.some((node) => node.node_id === state.selectedEdgeNodeId)) {
    clearSelectedEdgeNode();
  }
  const rows = [
    ...state.nodes.map(renderCompactNodeCard),
    `<button class="node-card add" id="show-node-form" type="button">+ Register Edge Node</button>`,
  ];
  document.getElementById("node-cards").innerHTML = rows.join("");
  document.querySelectorAll("[data-node-card]").forEach((card) => {
    card.classList.toggle("active", card.dataset.nodeCard === state.selectedEdgeNodeId);
    card.addEventListener("click", () => selectNode(card.dataset.nodeCard));
  });
  document.getElementById("show-node-form").addEventListener("click", () => {
    clearSelectedEdgeNode();
    document.getElementById("node-form").classList.remove("hidden");
    document.getElementById("node-detail").classList.add("hidden");
  });
  renderNodeDetail();
}

function clearSelectedEdgeNode() {
  state.selectedEdgeNodeId = null;
  state.selectedNodeId = null;
  state.selectedNodeLive = null;
  state.loadingNodeLive = false;
  document.getElementById("node-detail")?.classList.add("hidden");
}

async function selectNode(nodeId, options = {}) {
  const shouldToggle = options.toggle !== false;
  if (shouldToggle && state.selectedEdgeNodeId === nodeId) {
    clearSelectedEdgeNode();
    document.getElementById("node-form").classList.add("hidden");
    renderNodeCards();
    return;
  }
  state.selectedEdgeNodeId = nodeId;
  state.selectedNodeId = nodeId;
  state.selectedNodeLive = null;
  state.loadingNodeLive = true;
  document.getElementById("node-form").classList.add("hidden");
  render();
  await refreshSelectedNodeLive();
}

async function refreshSelectedNodeLive() {
  const nodeId = state.selectedEdgeNodeId;
  if (!nodeId) return;
  state.loadingNodeLive = true;
  renderNodeDetail();
  try {
    state.selectedNodeLive = await api(`/api/edge-nodes/${nodeId}/live`);
    recordVitalSample(nodeId, state.selectedNodeLive.metrics || {});
  } catch (error) {
    state.selectedNodeLive = { errors: { live: error.message } };
  } finally {
    state.loadingNodeLive = false;
    renderNodeCards();
  }
}

function renderNodeDetail() {
  const panel = document.getElementById("node-detail");
  if (!state.selectedEdgeNodeId) {
    panel.classList.add("hidden");
    panel.innerHTML = "";
    return;
  }
  panel.classList.remove("hidden");
  const node = state.nodes.find((item) => item.node_id === state.selectedEdgeNodeId);
  if (!node) {
    clearSelectedEdgeNode();
    panel.innerHTML = "";
    return;
  }
  const live = state.selectedNodeLive || {};
  const metrics = live.metrics || node.last_metrics?.host || {};
  const runtime = live.runtime || node.last_metrics?.runtime || {};
  const host = live.host || {};
  const containers = live.containers?.containers || node.last_inventory?.containers || [];
  const images = live.images?.images || [];
  const workloads = live.workloads?.workloads || [];
  panel.innerHTML = `
    <div class="panel-title">
      <div>
        <h2>${escapeHtml(node.node_name || "Edge Node")}</h2>
        <p>${escapeHtml(node.edge_api_url || "")}</p>
      </div>
      <button class="secondary" id="refresh-node-live" type="button">${state.loadingNodeLive ? "Loading..." : "Refresh Live"}</button>
    </div>
    ${vitalStatusPanel(metrics, runtime, node)}
    <div class="detail-grid">
      ${miniPanel("Host OS", [
        ["Hostname", host.hostname || node.hostname],
        ["Platform", host.platform || live.info?.platform],
        ["CPU", metrics.cpu_percent !== undefined ? `${metrics.cpu_percent}%` : ""],
        ["Memory", metrics.memory_percent !== undefined ? `${metrics.memory_percent}%` : ""],
        ["Disk", metrics.disk_percent !== undefined ? `${metrics.disk_percent}%` : ""],
      ])}
      ${miniPanel("Runtime", [
        ["Available", runtime.available],
        ["Runtime", runtime.runtime],
        ["Version", runtime.version],
      ])}
      ${miniPanel("Flow Folders", [
        ["Root", live.workloads?.workload_root],
        ["Workloads", workloads.length],
        ["Flow files", workloads.reduce((sum, item) => sum + (item.flow_files?.length || 0), 0)],
      ])}
    </div>
    <div class="detail-grid">
      ${containerPanel(containers)}
      ${imagePanel(images)}
      ${listPanel("Errors", Object.entries(live.errors || {}).map(([k, v]) => `${k}: ${v}`))}
    </div>
  `;
  document.getElementById("refresh-node-live").addEventListener("click", () => refreshSelectedNodeLive());
  bindNodeDetailActions();
}

function recordVitalSample(nodeId, metrics) {
  if (!metrics || metrics.cpu_percent === undefined) return;
  const rows = state.vitalHistory[nodeId] || [];
  rows.push({
    timestamp: Date.now(),
    cpu: Number(metrics.cpu_percent || 0),
    memory: Number(metrics.memory_percent || 0),
  });
  state.vitalHistory[nodeId] = rows.slice(-60);
}

function vitalStatusPanel(metrics, runtime, node) {
  const history = state.vitalHistory[state.selectedNodeId] || [];
  const load = Array.isArray(metrics.load_average) ? metrics.load_average.map((value) => Number(value).toFixed(2)).join(", ") : "";
  return `
    <div class="panel vital-panel">
      <div class="panel-title">
        <div>
          <h2>Host Vital Status</h2>
          <p class="muted">Last updated: ${escapeHtml(sgTime(metrics.timestamp) || sgTime(node.last_seen) || "n/a")}</p>
        </div>
        <span class="status-pill ${escapeHtml(node.status)}">${escapeHtml(node.status || "unknown")}</span>
      </div>
      <div class="vital-grid">
        ${vitalMetric("CPU", metrics.cpu_percent, "%", sparkline(history.map((item) => item.cpu)))}
        ${vitalMetric("Memory", metrics.memory_percent, "%", sparkline(history.map((item) => item.memory)))}
        ${vitalMetric("Disk", metrics.disk_percent, "%", "")}
        ${vitalMetric("Runtime", runtime.runtime || "n/a", "", runtime.available ? "available" : "unavailable")}
      </div>
      <div class="kv vital-kv">
        <div><span>Load average</span><strong>${metric(load)}</strong></div>
        <div><span>Uptime</span><strong>${metric(formatDuration(metrics.uptime_seconds))}</strong></div>
        <div><span>Host time</span><strong>${metric(metrics.host_time ? sgTime(metrics.host_time) : "")}</strong></div>
        <div><span>Last heartbeat</span><strong>${metric(sgTime(node.last_seen))}</strong></div>
      </div>
    </div>
  `;
}

function vitalMetric(label, value, suffix, graph) {
  const display = typeof value === "number" ? `${value.toFixed(1)}${suffix}` : `${value || "n/a"}${suffix}`;
  return `
    <div class="vital-card">
      <span>${escapeHtml(label)}</span>
      <strong>${escapeHtml(display)}</strong>
      ${graph ? `<div class="sparkline">${graph}</div>` : ""}
    </div>
  `;
}

function sparkline(values) {
  if (!values.length) return "";
  const width = 180;
  const height = 42;
  const points = values.map((value, index) => {
    const x = values.length === 1 ? width : (index / (values.length - 1)) * width;
    const y = height - (Math.max(0, Math.min(100, value)) / 100) * height;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(" ");
  return `<svg viewBox="0 0 ${width} ${height}" role="img"><polyline points="${points}" /></svg>`;
}

function formatDuration(seconds) {
  if (seconds === undefined || seconds === null || seconds === "") return "";
  const value = Number(seconds);
  const days = Math.floor(value / 86400);
  const hours = Math.floor((value % 86400) / 3600);
  const minutes = Math.floor((value % 3600) / 60);
  return `${days}d ${hours}h ${minutes}m`;
}

function miniPanel(title, rows) {
  return `
    <div class="mini-panel">
      <h3>${escapeHtml(title)}</h3>
      <div class="kv">
        ${rows.map(([key, value]) => `<div><span>${escapeHtml(key)}</span><strong>${metric(value)}</strong></div>`).join("")}
      </div>
    </div>
  `;
}

function listPanel(title, rows) {
  return `
    <div class="mini-panel">
      <h3>${escapeHtml(title)}</h3>
      ${rows.length ? rows.map((row) => `<p>${escapeHtml(row)}</p>`).join("") : `<p class="empty">No records.</p>`}
    </div>
  `;
}

function containerPanel(containers) {
  return `
    <div class="mini-panel">
      <h3>Containers (${containers.length})</h3>
      ${containers.length ? containers.map((container) => `
        <div class="mini-card">
          <strong>${escapeHtml(containerName(container))}</strong>
          <span>${escapeHtml(container.Image || container.image || "")}</span>
          <span>${escapeHtml(containerStatus(container))}</span>
          <span>ports: ${escapeHtml(formatPortMappings(runtimePortMappings(container)))}</span>
          ${portLinksForNode(state.selectedNodeId, runtimePortMappings(container))}
          <div class="actions">
            <button class="inline-action" data-edge-container="${escapeHtml(containerName(container))}" data-container-action="start">Start</button>
            <button class="inline-action" data-edge-container="${escapeHtml(containerName(container))}" data-container-action="stop">Stop</button>
            <button class="inline-action" data-edge-container="${escapeHtml(containerName(container))}" data-container-action="restart">Restart</button>
          </div>
        </div>
      `).join("") : `<p class="empty">No containers.</p>`}
    </div>
  `;
}

function imagePanel(images) {
  return `
    <div class="mini-panel">
      <h3>Images (${images.length})</h3>
      ${images.length ? images.map((image) => {
        const parsed = parseRuntimeImage(image);
        const tracked = hubTrackedImage(parsed);
        return `
          <div class="mini-card">
            <strong>${escapeHtml(parsed.name)}</strong>
            <span>tag: ${escapeHtml(parsed.tag)}</span>
            <span>tracked by Hub: ${tracked ? "yes" : "no"}</span>
            <span>${escapeHtml(parsed.id)}</span>
            <div class="actions">
              <button class="inline-action" data-node-detail-remove-image="${escapeHtml(parsed.tag ? `${parsed.name}:${parsed.tag}` : parsed.name)}" data-force="false">Remove</button>
              <button class="inline-action secondary" data-node-detail-remove-image="${escapeHtml(parsed.tag ? `${parsed.name}:${parsed.tag}` : parsed.name)}" data-force="true">Force Remove</button>
            </div>
          </div>
        `;
      }).join("") : `<p class="empty">No images.</p>`}
    </div>
  `;
}

function bindNodeDetailActions() {
  document.querySelectorAll("[data-edge-container]").forEach((button) => {
    button.addEventListener("click", async () => {
      await runContainerCommand(state.selectedNodeId, button.dataset.edgeContainer, button.dataset.containerAction, button, async () => {
        await selectNode(state.selectedNodeId, { toggle: false });
      });
    });
  });
  document.querySelectorAll("[data-node-detail-remove-image]").forEach((button) => {
    button.addEventListener("click", async () => {
      const image = button.dataset.nodeDetailRemoveImage;
      const force = button.dataset.force === "true";
      if (!confirm(`Remove ${image} from this Edge node?`)) return;
      const key = `edge-image:${state.selectedNodeId}:${image}`;
      const releaseButton = setButtonBusy(button, "Removing...");
      beginBusy(key, "Removing Edge image...");
      try {
        await api(`/api/edge-nodes/${state.selectedNodeId}/images/remove`, {
          method: "POST",
          body: JSON.stringify({ image, force }),
        });
        message("Edge image remove command sent.");
        await selectNode(state.selectedNodeId, { toggle: false });
        await loadAll();
      } catch (error) {
        message(error.message, true);
      } finally {
        endBusy(key);
        releaseButton();
      }
    });
  });
}

function containerName(container) {
  const names = container.Names || container.names;
  if (Array.isArray(names)) return names.join(", ");
  return names || container.Name || container.name || container.raw || "container";
}

function containerStatus(container) {
  const state = container.State || container.state;
  const status = container.Status || container.status;
  const normalizedState = String(state || "").toLowerCase();
  if (["running", "exited", "stopped", "created", "paused", "dead"].includes(normalizedState)) {
    const exitCode = container.ExitCode ?? container.exit_code;
    return normalizedState === "exited" && exitCode !== undefined ? `exited (${exitCode})` : normalizedState;
  }
  return status || state || "";
}

function artifactInventoryRows() {
  if (!state.artifactInventory) return [];
  return (state.artifactInventory.container_images || []).map((item) => ({
    ...item,
    kind: "Container image archive",
    deleteKind: "container-image",
  }));
}

function renderArtifactSummaryCards() {
  const target = document.getElementById("artifact-summary-cards");
  if (!target) return;
  const incomingCount = artifactInventoryRows().length;
  const edgeImageCount = (state.edgeImages || []).filter((row) => !row.error).length;
  target.innerHTML = `
    <div class="flow-summary-card"><span>Artifact Jobs</span><strong>${escapeHtml(state.artifactJobs.length)}</strong></div>
    <div class="flow-summary-card"><span>Incoming Bundles</span><strong>${escapeHtml(incomingCount)}</strong></div>
    <div class="flow-summary-card"><span>Hub Cached Images</span><strong>${escapeHtml(state.artifacts.length)}</strong></div>
    <div class="flow-summary-card"><span>Edge Runtime Images</span><strong>${escapeHtml(edgeImageCount)}</strong></div>
  `;
}

function renderArtifactCards() {
  cardGrid("artifact-jobs-list", state.artifactJobs, (j) => {
    const busy = state.imports[j.job_id] ? "Importing to Hub..." : state.deletes[`job:${j.job_id}`] ? "Deleting..." : "";
    const actions = [];
    if (!busy && j.status !== "queued" && j.status !== "running") actions.push(ActionButton("Retry", { "data-retry-job": j.job_id }, "secondary"));
    if (!busy && j.status !== "queued" && j.status !== "running") actions.push(ActionButton("Delete from Artifact", { "data-delete-job": j.job_id }, "danger"));
    const hubCopy = state.artifacts.find((artifact) => artifact.source_job_id === j.job_id);
    const platform = artifactJobPlatform(j, hubCopy);
    return `
      <div class="artifact-card job-card">
        <div class="artifact-card-header">
          <h3>${escapeHtml(j.job_name)}</h3>
          ${StatusBadge(j.status)}
        </div>
        <div class="artifact-card-meta">
          <span>Platform: ${escapeHtml(platform)}</span>
          <span>Hub copy: ${hubCopy ? "cached" : j.status === "completed" ? "auto-import pending" : "waiting"}</span>
          <span>Created: ${escapeHtml(sgTime(j.created_at) || "n/a")}</span>
          <span>Updated: ${escapeHtml(sgTime(j.updated_at) || "n/a")}</span>
        </div>
        <div class="actions artifact-card-actions">${busy || actions.join("")}</div>
      </div>
    `;
  });

  cardGrid("artifacts-list", state.artifacts, (a) => `
    <div class="artifact-card hub-image-card ${state.selectedArtifactId === a.artifact_id ? "active" : ""}" data-hub-artifact="${a.artifact_id}">
        <div class="artifact-card-header">
          <h3>${escapeHtml(hubArtifactDisplay(a).image)}</h3>
          ${StatusBadge(a.status || "cached", "Cached")}
        </div>
        <div class="artifact-card-meta">
          <span>Job: ${escapeHtml(hubArtifactDisplay(a).job)}</span>
          <span>Platform: ${escapeHtml(hubArtifactDisplay(a).platform)}</span>
          <span>Created: ${escapeHtml(sgTime(a.created_at) || "n/a")}</span>
          <span>Updated: ${escapeHtml(sgTime(a.updated_at) || "n/a")}</span>
        </div>
        <div class="actions artifact-card-actions">
          ${ActionButton("Deploy to Edge", { "data-artifact-deploy-edge": a.artifact_id })}
          ${state.deletes[`artifact:${a.artifact_id}`] ? "Deleting..." : ActionButton("Delete from Hub", { "data-delete-artifact": a.artifact_id }, "danger")}
        </div>
    </div>
  `);

  document.querySelectorAll("[data-hub-artifact]").forEach((card) => {
    card.addEventListener("click", (event) => {
      if (event.target.closest("button") || event.target.closest("select")) return;
      state.selectedArtifactId = card.dataset.hubArtifact;
      render();
    });
  });
  const inventoryRows = artifactInventoryRows();
  if (state.artifactInventory) {
    const incoming = document.getElementById("artifact-incoming-folder");
    if (incoming) incoming.textContent = state.artifactInventory.incoming_images_dir ? `Incoming: ${state.artifactInventory.incoming_images_dir}` : "";
  }
  cardGrid("artifact-server-inventory", inventoryRows, (item) => `
    <div class="artifact-card artifact-bundle-card">
      <div class="artifact-card-header">
        <h3>${escapeHtml(displayArtifactInventoryName(item).title)}</h3>
        <div class="artifact-badge-row">
          ${StatusBadge("created", item.kind)}
          ${artifactInventoryInHub(item) ? StatusBadge("running", "In Hub") : ""}
        </div>
      </div>
      <div class="artifact-card-meta">
        <span>${escapeHtml(displayArtifactInventoryName(item).subtitle)}</span>
        <span>Platform: ${escapeHtml(displayArtifactInventoryName(item).platform)}</span>
        <span>Size: ${formatBytes(item.size)}</span>
        <span>Updated: ${escapeHtml(item.updated_at ? sgTime(new Date(item.updated_at * 1000).toISOString()) : "n/a")}</span>
      </div>
      <div class="actions artifact-card-actions">
        ${artifactInventoryDeployToHubButton(item)}
        ${state.deletes[`artifact-server:${item.deleteKind}:${item.name}`] ? "Deleting..." : ActionButton("Delete from Artifact", { "data-delete-artifact-server-kind": item.deleteKind, "data-delete-artifact-server-name": item.name }, "danger")}
      </div>
    </div>
  `, "Artifact Server has no bundles or cached image archives yet.");
  document.querySelectorAll("[data-delete-artifact-server-name]").forEach((button) => {
    button.addEventListener("click", async () => {
      if (!confirm("Delete this item from Artifact Server storage?")) return;
      const kind = button.dataset.deleteArtifactServerKind;
      const name = button.dataset.deleteArtifactServerName;
      const key = `artifact-server:${kind}:${name}`;
      beginBusy(key, "Deleting Artifact Server storage...");
      state.deletes[key] = true;
      render();
      try {
        await api(`/api/artifact-server/inventory/${kind}/${encodeURIComponent(name)}`, { method: "DELETE" });
        delete state.deletes[key];
        message("Artifact Server storage item deleted.");
        await loadAll();
      } catch (error) {
        delete state.deletes[key];
        render();
        message(error.message, true);
      } finally {
        endBusy(key);
      }
    });
  });

  document.querySelectorAll("[data-import-job]").forEach((button) => {
    button.addEventListener("click", async () => {
      const key = `import:${button.dataset.importJob}`;
      beginBusy(key, "Importing image to Hub...");
      state.imports[button.dataset.importJob] = true;
      render();
      try {
        const result = await api(`/api/artifact-jobs/${button.dataset.importJob}/import`, { method: "POST" });
        delete state.imports[button.dataset.importJob];
        message(`Imported to Hub cache: ${result.name}`);
        await loadAll();
      } catch (error) {
        delete state.imports[button.dataset.importJob];
        render();
        message(error.message, true);
      } finally {
        endBusy(key);
      }
    });
  });
  document.querySelectorAll("[data-artifact-deploy-edge]").forEach((button) => {
    button.addEventListener("click", () => {
      state.selectedArtifactId = button.dataset.artifactDeployEdge;
      showView("containers");
      const form = document.getElementById("container-deploy-form");
      form?.classList.remove("hidden");
      const artifactSelect = document.getElementById("deploy-container-artifact");
      if (artifactSelect) {
        updateDeployContainerArtifacts();
        artifactSelect.value = state.selectedArtifactId;
      }
      message("Select an Edge node and deploy this Hub image.");
    });
  });

}

function renderEdgeRuntimeImages() {
  const knownGroups = state.nodes.map((node) => ({
    node,
    rows: state.edgeImages.filter((row) => row.node_id === node.node_id),
  })).filter((group) => group.rows.length);
  const knownIds = new Set(state.nodes.map((node) => node.node_id));
  const unknownGroups = state.edgeImages
    .filter((row) => !knownIds.has(row.node_id))
    .reduce((groups, row) => {
      let group = groups.find((item) => item.node.node_id === row.node_id);
      if (!group) {
        group = { node: { node_id: row.node_id, node_name: row.node_name || row.node_id, status: "unknown" }, rows: [] };
        groups.push(group);
      }
      group.rows.push(row);
      return groups;
    }, []);
  const groups = knownGroups.concat(unknownGroups);
  cardGrid("edge-runtime-images", groups, (group) => `
    <div class="edge-group edge-image-group">
      <div class="edge-image-summary">
        <div class="edge-image-node-info">
          <div class="edge-image-node-title">
            <strong>${escapeHtml(group.node.node_name || group.node.node_id)}</strong>
            ${StatusBadge(group.node.status || "unknown")}
          </div>
          <small title="${escapeHtml(group.node.edge_api_url || group.node.ip_address || "No endpoint configured")}">${escapeHtml(group.node.edge_api_url || group.node.ip_address || "No endpoint configured")}</small>
        </div>
        <span class="edge-image-count">${group.rows.filter((row) => !row.error).length} images</span>
      </div>
      <div class="edge-group-body edge-image-grid">
        ${group.rows.map((row) => renderEdgeImageCard(row)).join("")}
      </div>
    </div>
  `, "No Edge images reported.");

  document.querySelectorAll("[data-remove-edge-image]").forEach((button) => {
    button.addEventListener("click", async () => {
      const image = button.dataset.removeEdgeImage;
      const nodeId = button.dataset.removeEdgeNode;
      const force = button.dataset.force === "true";
      if (!confirm(`${force ? "Force remove" : "Remove"} ${image} from this Edge node?`)) return;
      const key = `edge-image:${nodeId}:${image}`;
      const releaseButton = setButtonBusy(button, "Removing...");
      beginBusy(key, "Removing Edge image...");
      try {
        await api(`/api/edge-nodes/${nodeId}/images/remove`, {
          method: "POST",
          body: JSON.stringify({ image, force }),
        });
        message("Edge image remove command sent.");
        await loadAll();
      } catch (error) {
        message(error.message, true);
      } finally {
        endBusy(key);
        releaseButton();
      }
    });
  });
  document.querySelectorAll("[data-copy-image-id]").forEach((button) => {
    button.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(button.dataset.copyImageId || "");
        message("Image ID copied.");
      } catch {
        message("Could not copy image ID.", true);
      }
    });
  });
}

function renderEdgeImageCard(row) {
  if (row.error) {
    return `
      <div class="artifact-card edge-image-card">
        <div class="artifact-card-header">
          <h3>${escapeHtml(row.node_name || "Edge node")}</h3>
          ${StatusBadge("error", "Error")}
        </div>
        <p class="muted">${escapeHtml(row.error)}</p>
      </div>
    `;
  }
  const parsed = parseRuntimeImage(row.image);
  const tracked = hubTrackedImage(parsed);
  const ref = parsed.tag ? `${parsed.name}:${parsed.tag}` : parsed.name;
  const fullImage = parsed.tag ? `${parsed.name}:${parsed.tag}` : parsed.name;
  const shortId = shortImageId(parsed.id);
  return `
    <div class="artifact-card edge-image-card">
      <div class="artifact-card-header">
        <h3>${escapeHtml(fullImage)}</h3>
        ${tracked ? StatusBadge("running", "Tracked by Hub") : StatusBadge("unknown", "Untracked")}
      </div>
      <div class="artifact-card-meta">
        <span class="image-id-row">Image ID: <code title="${escapeHtml(parsed.id || "n/a")}">${escapeHtml(shortId)}</code>${parsed.id ? ActionButton("Copy", { "data-copy-image-id": parsed.id }, "secondary") : ""}</span>
      </div>
      <div class="actions artifact-card-actions">
        ${ActionButton("Remove from Edge", { "data-remove-edge-image": ref, "data-remove-edge-node": row.node_id, "data-force": "false" }, "secondary")}
        ${ActionButton("Force Remove", { "data-remove-edge-image": ref, "data-remove-edge-node": row.node_id, "data-force": "true" }, "danger")}
      </div>
    </div>
  `;
}

function shortImageId(id) {
  if (!id) return "n/a";
  const cleaned = String(id).replace(/^sha256:/, "");
  return cleaned.length > 16 ? `${cleaned.slice(0, 16)}...` : cleaned;
}

async function scanIncomingImages() {
  const key = "scan-incoming-images";
  const button = document.getElementById("scan-incoming-images");
  const releaseButton = setButtonBusy(button, "Scanning...");
  beginBusy(key, "Scanning Artifact incoming image folder...");
  openCommandLog("Scan Artifact incoming images");
  appendCommandLog("Request", {});
  try {
    const result = await api("/api/artifact-server/inventory/scan-incoming", { method: "POST" });
    finishCommandLog(true, result);
    message(result.count ? `Scanned ${result.count} incoming image archive${result.count === 1 ? "" : "s"}.` : "No incoming image archives found.");
    await loadAll();
  } catch (error) {
    finishCommandLog(false, error.detail || error.message);
    message(error.message, true);
  } finally {
    endBusy(key);
    releaseButton();
  }
}

function renderContainersByEdge() {
  const filter = document.getElementById("container-filter")?.value?.trim().toLowerCase() || "";
  document.querySelectorAll("[data-container-status-filter]").forEach((button) => {
    button.classList.toggle("active", button.dataset.containerStatusFilter === state.containerStatusFilter);
  });
  const rows = [];
  for (const node of state.nodes) {
    const nodeImagesError = state.edgeImages.find((item) => item.node_id === node.node_id && item.error)?.error;
    const live = state.selectedNodeId === node.node_id && state.selectedNodeLive
      ? state.selectedNodeLive
      : state.edgeLive.find((item) => item.node_id === node.node_id);
    const containers = live?.containers?.containers || [];
    const entries = buildContainerEntries(node, containers);
    const nodeMatches = filter && searchText([node.node_name, node.status, node.platform_key]).includes(filter);
    const visibleEntries = entries.filter((entry) => containerEntryMatchesStatus(entry, node));
    const filteredEntries = filter && !nodeMatches
      ? visibleEntries.filter((entry) => containerEntrySearch(entry, node).includes(filter))
      : visibleEntries;
    if (!filter || nodeMatches || filteredEntries.length || (state.containerStatusFilter === "offline" && nodeStatus(node) !== "online")) {
      rows.push({ node, containers: filteredEntries, total: entries.length, visibleTotal: visibleEntries.length, error: nodeImagesError });
    }
  }
  cardGrid("containers-by-edge", rows, (row) => `
    <div class="edge-group edge-group-card">
      ${renderEdgeGroupHeader(row.node, row.total, row.visibleTotal, row.node.node_id)}
      ${row.error ? `<p>${escapeHtml(row.error)}</p>` : ""}
      <div class="${state.collapsedEdges[row.node.node_id] ? "hidden" : "edge-group-body"}">
        ${row.containers.length ? renderContainerTable(row.node, row.containers) : `<p class="empty">No containers match this filter.</p>`}
      </div>
    </div>
  `, "No Edge nodes or containers found.");
  document.querySelectorAll("[data-toggle-edge]").forEach((button) => {
    button.addEventListener("click", () => {
      const nodeId = button.dataset.toggleEdge;
      state.collapsedEdges[nodeId] = !state.collapsedEdges[nodeId];
      renderContainersByEdge();
    });
  });
  document.querySelectorAll("[data-container-node]").forEach((button) => {
    button.addEventListener("click", async () => {
      await runContainerCommand(button.dataset.containerNode, button.dataset.edgeContainer, button.dataset.containerAction, button, async () => {
        await loadAll();
      });
    });
  });
  bindNodeRedSafetyButtons();
  bindRemoveWorkloadButtons();
}

function renderEdgeGroupHeader(node, total, visibleTotal, collapseKey) {
  const collapsed = Boolean(state.collapsedEdges[collapseKey]);
  return `
    <button class="edge-group-header edge-group-summary" data-toggle-edge="${escapeHtml(collapseKey)}" type="button">
      <span class="edge-toggle">${collapsed ? ">" : "v"}</span>
      <span class="edge-main">
        <strong>${escapeHtml(node.node_name || node.node_id)}</strong>
        <small>${escapeHtml(node.edge_api_url || node.ip_address || "No endpoint configured")}</small>
      </span>
      ${StatusBadge(node.status || "unknown")}
      <span class="edge-meta">${escapeHtml(visibleTotal)} shown / ${escapeHtml(total)} total</span>
      <span class="edge-meta">Last seen ${escapeHtml(sgTime(node.last_seen) || "n/a")}</span>
    </button>
  `;
}

function containerEntryMatchesStatus(entry, node) {
  const filter = state.containerStatusFilter || "all";
  if (filter === "all") return true;
  if (filter === "offline") return nodeStatus(node) !== "online";
  if (filter === "managed") return Boolean(entry.workload);
  const status = String(entry.container ? containerStatus(entry.container) : workloadStatus(entry.workload)).toLowerCase();
  if (filter === "running") return status.includes("running");
  if (filter === "stopped") return ["stopped", "exited", "created", "missing"].some((item) => status.includes(item));
  return true;
}

function renderContainerTable(node, entries) {
  return `
    <div class="container-table">
      <div class="container-row container-head">
        <span>Name</span>
        <span>Image</span>
        <span>Status</span>
        <span>Ports</span>
        <span>Data path</span>
        <span>Hub</span>
        <span>Actions</span>
      </div>
      ${entries.map((entry) => renderContainerEntry(node, entry)).join("")}
    </div>
  `;
}

function buildContainerEntries(node, runtimeContainers) {
  const entries = runtimeContainers.map((container) => {
    const workload = findWorkloadForContainer(node.node_id, containerName(container));
    return { kind: "runtime", container, workload };
  });
  const seenWorkloadIds = new Set(entries.map((entry) => entry.workload?.workload_id).filter(Boolean));
  for (const workload of state.workloads.filter((item) => item.node_id === node.node_id)) {
    if (!seenWorkloadIds.has(workload.workload_id)) {
      entries.push({ kind: "managed-missing", container: null, workload });
    }
  }
  return entries;
}

function renderContainerEntry(node, entry) {
  const workload = entry.workload;
  const container = entry.container;
  const managed = Boolean(workload);
  const name = container ? containerName(container) : (workload?.desired_state?.container_name || workload?.slug || "missing");
  const image = container?.Image || container?.image || workload?.desired_state?.image || "n/a";
  const status = container ? containerStatus(container) : workloadStatus(workload);
  const ports = container ? runtimePortMappings(container) : (workload?.desired_state?.ports || []);
  const dataPath = managed ? (workload.desired_state?.host_data_path || workload.root_path || "Edge workload folder") : "unmanaged";
  return `
    <div class="container-row container-item">
      <span><strong>${escapeHtml(name)}</strong></span>
      <span class="truncate">${escapeHtml(image)}</span>
      <span>${StatusBadge(status)}</span>
      <span>${PortPills(node.node_id, ports)}</span>
      <span class="truncate">${escapeHtml(dataPath)}</span>
      <span>${managed ? StatusBadge("running", "Hub-managed") : StatusBadge("unknown", "Unmanaged")}</span>
      <div class="actions compact-actions">
        ${ActionButton("Start", { "data-container-node": node.node_id, "data-edge-container": name, "data-container-action": "start" })}
        ${ActionButton("Stop", { "data-container-node": node.node_id, "data-edge-container": name, "data-container-action": "stop" }, "secondary")}
        ${ActionButton("Restart", { "data-container-node": node.node_id, "data-edge-container": name, "data-container-action": "restart" }, "secondary")}
        ${managed ? ActionButton("Remove", { "data-remove-workload": workload.workload_id }, "danger") : ""}
      </div>
    </div>
  `;
}

function bindRemoveWorkloadButtons() {
  document.querySelectorAll("[data-remove-workload]").forEach((button) => {
    button.addEventListener("click", async () => {
      const workload = state.workloads.find((item) => item.workload_id === button.dataset.removeWorkload);
      if (!confirm(`Remove ${workload?.name || "this container"} from Edge? Host data will be kept.`)) return;
      const key = `remove-workload:${button.dataset.removeWorkload}`;
      const releaseButton = setButtonBusy(button, "Removing...");
      beginBusy(key, "Removing container...");
      openCommandLog(`Remove container: ${workload?.name || button.dataset.removeWorkload}`);
      appendCommandLog("Request", { workload_id: button.dataset.removeWorkload, keep_data: true });
      try {
        const result = await api(`/api/workloads/${button.dataset.removeWorkload}/remove`, { method: "POST" });
        finishCommandLog(true, result);
        message("Container removed. Host data was kept.");
        await loadAll();
      } catch (error) {
        finishCommandLog(false, error.detail || error.message);
        message(error.message, true);
      } finally {
        endBusy(key);
        releaseButton();
      }
    });
  });
}

function bindSnapshotWorkloadButtons() {
  document.querySelectorAll("[data-snapshot-workload]").forEach((button) => {
    button.addEventListener("click", async () => {
      const workload = state.workloads.find((item) => item.workload_id === button.dataset.snapshotWorkload);
      const reason = prompt("Snapshot reason", "manual");
      if (reason === null) return;
      const key = `snapshot-workload:${button.dataset.snapshotWorkload}`;
      const releaseButton = setButtonBusy(button, "Snapshotting...");
      beginBusy(key, "Creating workload snapshot...");
      openCommandLog(`Snapshot workload: ${workload?.name || button.dataset.snapshotWorkload}`);
      appendCommandLog("Request", { workload_id: button.dataset.snapshotWorkload, reason });
      try {
        const result = await api(`/api/workloads/${button.dataset.snapshotWorkload}/snapshot`, {
          method: "POST",
          body: JSON.stringify({ reason }),
        });
        finishCommandLog(true, result);
        message(`Snapshot created: ${result.name}`);
      } catch (error) {
        finishCommandLog(false, error.detail || error.message);
        message(error.message, true);
      } finally {
        endBusy(key);
        releaseButton();
      }
    });
  });
}

function bindNodeRedSafetyButtons() {
  document.querySelectorAll("[data-nodered-runtime]").forEach((button) => {
    button.addEventListener("click", async () => {
      const workload = state.workloads.find((item) => item.workload_id === button.dataset.noderedRuntime);
      const key = `nodered-runtime:${button.dataset.noderedRuntime}`;
      const releaseButton = setButtonBusy(button, "Enabling...");
      beginBusy(key, "Enabling Node-RED runtime controls...");
      openCommandLog(`Enable Node-RED controls: ${workload?.name || button.dataset.noderedRuntime}`);
      appendCommandLog("Request", { workload_id: button.dataset.noderedRuntime });
      try {
        const result = await api(`/api/workloads/${button.dataset.noderedRuntime}/nodered/runtime-controls`, { method: "POST" });
        finishCommandLog(true, result);
        message("Node-RED start/stop controls enabled. Restart Node-RED if the editor is already open.");
        await loadAll();
      } catch (error) {
        finishCommandLog(false, error.detail || error.message);
        message(error.message, true);
      } finally {
        endBusy(key);
        releaseButton();
      }
    });
  });

  document.querySelectorAll("[data-nodered-disable-flows]").forEach((button) => {
    button.addEventListener("click", async () => {
      const workload = state.workloads.find((item) => item.workload_id === button.dataset.noderedDisableFlows);
      const startAfterDisable = button.dataset.startAfterDisable !== "false";
      const actionText = startAfterDisable ? "then start it again" : "and leave it stopped";
      if (!confirm(`Stop ${workload?.name || "Node-RED"}, disable all flow tabs in flows.json, ${actionText}? A backup file will be created first.`)) return;
      const key = `nodered-disable:${button.dataset.noderedDisableFlows}`;
      const releaseButton = setButtonBusy(button, "Disabling...");
      beginBusy(key, startAfterDisable ? "Disabling Node-RED flows before start..." : "Disabling Node-RED flows...");
      openCommandLog(`${startAfterDisable ? "Disable flows + start" : "Disable flows"}: ${workload?.name || button.dataset.noderedDisableFlows}`);
      appendCommandLog("Request", { workload_id: button.dataset.noderedDisableFlows, start_after_disable: startAfterDisable });
      try {
        const result = await api(`/api/workloads/${button.dataset.noderedDisableFlows}/nodered/disable-flows`, {
          method: "POST",
          body: JSON.stringify({ start_after_disable: startAfterDisable }),
        });
        finishCommandLog(true, result);
        message(startAfterDisable ? "Node-RED flows disabled and container start requested." : "Node-RED flows disabled. Container was left stopped.");
        await loadAll();
      } catch (error) {
        finishCommandLog(false, error.detail || error.message);
        message(error.message, true);
      } finally {
        endBusy(key);
        releaseButton();
      }
    });
  });
}

function findWorkloadForContainer(nodeId, name) {
  return state.workloads.find((workload) => {
    const desired = workload.desired_state || {};
    return workload.node_id === nodeId && (desired.container_name === name || workload.slug === name || workload.name === name);
  });
}

function workloadStatus(workload) {
  const status = workload?.desired_state?.status || workload?.drift_status || "missing";
  if (["deployed", "restored", "flows_disabled"].includes(status)) return "missing";
  return status;
}

function statusClass(status) {
  const value = String(status || "").toLowerCase();
  if (value === "running" || value === "compatible" || value === "deployed") return "running";
  if (["failed", "missing", "error", "blocked"].some((item) => value.includes(item))) return "error";
  if (value.includes("warning") || value.includes("warn")) return "created";
  if (["exited", "stopped"].some((item) => value.includes(item))) return "stopped";
  if (["created", "deploying", "queued"].some((item) => value.includes(item))) return "created";
  return "unknown";
}

function StatusBadge(status, label = null) {
  return `<span class="status-pill ${escapeHtml(statusClass(status))}">${escapeHtml(label || status || "unknown")}</span>`;
}

function ActionButton(label, attrs = {}, variant = "") {
  const attrText = Object.entries(attrs)
    .map(([key, value]) => `${key}="${escapeHtml(value)}"`)
    .join(" ");
  return `<button class="inline-action action-button ${variant}" ${attrText} type="button">${escapeHtml(label)}</button>`;
}

function PortPill(nodeId, port) {
  const protocol = port.protocol || "tcp";
  const hostPort = port.host_port || port.HostPort || port.hostPort;
  const containerPort = port.container_port || port.ContainerPort || port.containerPort;
  if (!hostPort || !containerPort) return "";
  const href = protocol === "tcp" ? `http://${nodeHost(nodeId)}:${hostPort}/` : "";
  const label = `${hostPort}:${containerPort}/${protocol}`;
  return href
    ? `<a class="port-pill" href="${escapeHtml(href)}" target="_blank" rel="noreferrer">${escapeHtml(label)} <span>open</span></a>`
    : `<span class="port-pill muted-pill">${escapeHtml(label)}</span>`;
}

function PortPills(nodeId, ports) {
  const pills = (ports || []).map((port) => PortPill(nodeId, port)).filter(Boolean);
  return pills.length ? `<div class="port-pill-row">${pills.join("")}</div>` : `<span class="muted">No ports</span>`;
}

function searchText(values) {
  return values.filter((value) => value !== undefined && value !== null).join(" ").toLowerCase();
}

function containerEntrySearch(entry, node) {
  const workload = entry.workload || {};
  const desired = workload.desired_state || {};
  const container = entry.container || {};
  return searchText([
    node.node_name,
    containerName(container),
    desired.container_name,
    workload.name,
    workload.slug,
    container.Image || container.image,
    desired.image,
    containerStatus(container),
    workloadStatus(workload),
    entry.workload ? "managed" : "unmanaged",
    formatPortMappings(entry.container ? runtimePortMappings(entry.container) : (desired.ports || [])),
  ]);
}

function renderNodeRedFlows() {
  const rows = noderedRuntimeRows();
  cardGrid("nodered-containers", rows, renderNodeRedContainerEntry, "No managed Node-RED runtimes yet.");
  document.querySelectorAll("[data-toggle-nodered-container]").forEach((button) => {
    button.addEventListener("click", () => {
      const id = button.dataset.toggleNoderedContainer;
      state.expandedNodeRedContainers[id] = !state.expandedNodeRedContainers[id];
      if (!state.expandedNodeRedContainers[id]) {
        if (state.selectedFlowWorkloadId === id) {
          state.selectedFlowWorkloadId = null;
          state.selectedWorkloadFlows = null;
        }
        if (state.selectedNodeRedWorkloadId === id) disconnectNodeRedFrame();
      }
      renderNodeRedFlows();
    });
  });
  document.querySelectorAll("[data-open-nodered]").forEach((button) => {
    button.addEventListener("click", () => toggleNodeRedFrame(button.dataset.openNodered, button.dataset.noderedTitle, button.dataset.noderedWorkload));
  });
  document.querySelectorAll("[data-show-nodered-flows]").forEach((button) => {
    button.addEventListener("click", () => toggleNodeRedFlowDetail(button.dataset.showNoderedFlows));
  });
  document.querySelectorAll("[data-flow-action]").forEach((button) => {
    button.addEventListener("click", async () => runContainerCommand(button.dataset.flowNode, button.dataset.flowContainer, button.dataset.flowAction, button));
  });
  document.querySelectorAll("[data-save-flow]").forEach((button) => {
    button.addEventListener("click", () => saveFlowToHub(state.selectedFlowWorkloadId, button.dataset.saveFlow));
  });
  document.querySelectorAll("[data-flow-state]").forEach((button) => {
    button.addEventListener("click", () => setFlowState(state.selectedFlowWorkloadId, button.dataset.flowState, button.dataset.flowDisabled === "true", button));
  });
  document.querySelectorAll("[data-close-nodered-frame]").forEach((button) => {
    button.addEventListener("click", () => {
      disconnectNodeRedFrame();
      renderNodeRedFlows();
    });
  });
  bindNodeRedSafetyButtons();
}

function noderedRuntimeRows() {
  const liveByNode = new Map();
  for (const live of state.edgeLive || []) {
    liveByNode.set(live.node_id, live);
  }
  if (state.selectedNodeId && state.selectedNodeLive) {
    liveByNode.set(state.selectedNodeId, state.selectedNodeLive);
  }
  return state.workloads
    .filter((workload) => workload.workload_type === "nodered" || String(workload.desired_state?.image || "").includes("node-red"))
    .map((workload) => {
      const node = state.nodes.find((item) => item.node_id === workload.node_id) || {};
      const live = liveByNode.get(workload.node_id);
      const containers = live?.containers?.containers || [];
      const container = containers.find((item) => containerName(item) === workload.desired_state?.container_name || containerName(item) === workload.slug || containerName(item) === workload.name);
      const runtimePorts = container ? runtimePortMappings(container) : [];
      const desiredPorts = workload.desired_state?.ports || [];
      const nodeRedPort = runtimePorts.find((port) => Number(port.container_port) === 1880 && (port.protocol || "tcp") === "tcp")
        || desiredPorts.find((port) => Number(port.container_port) === 1880 && (port.protocol || "tcp") === "tcp");
      const url = nodeRedPort ? `http://${nodeHost(workload.node_id)}:${nodeRedPort.host_port}/` : "";
      return { workload, node, container, runtimePorts, desiredPorts, nodeRedPort, url };
    });
}

function latestFlowDeploymentStatus() {
  const values = Object.values(state.flowDeployResults || {});
  if (!values.length) return "No deployment yet";
  const latest = values[values.length - 1];
  const rows = latest.results || [];
  if (!rows.length) return latest.status || "No deployment yet";
  const failed = rows.filter((row) => row.status === "failed").length;
  return failed ? `${failed} failed` : "Deployed";
}

function renderFlowSummaryCards() {
  const target = document.getElementById("flow-summary-cards");
  if (!target) return;
  const runtimes = noderedRuntimeRows();
  const running = runtimes.filter((row) => String(row.container ? containerStatus(row.container) : workloadStatus(row.workload)).toLowerCase().includes("running")).length;
  const deploymentStatus = latestFlowDeploymentStatus();
  target.innerHTML = `
    <div class="flow-summary-card"><span>Flow Packages</span><strong>${escapeHtml(state.flowPackages.length)}</strong></div>
    <div class="flow-summary-card"><span>Node-RED Runtimes</span><strong>${escapeHtml(runtimes.length)}</strong></div>
    <div class="flow-summary-card"><span>Running Runtimes</span><strong>${escapeHtml(running)}</strong></div>
    <div class="flow-summary-card"><span>Last Deployment</span><strong>${escapeHtml(deploymentStatus)}</strong></div>
  `;
}

function renderNodeRedContainerEntry(row) {
  const status = row.container ? containerStatus(row.container) : "not found live";
  const ports = row.runtimePorts.length ? row.runtimePorts : row.desiredPorts;
  const dataPath = row.workload.desired_state?.host_data_path || row.workload.root_path || "Edge workload folder";
  return `
    <div class="runtime-card">
      <div class="nodered-container-header">
        <span class="runtime-title">${escapeHtml(row.workload.desired_state?.container_name || row.workload.name)}</span>
        <span class="runtime-meta">${escapeHtml(row.node.node_name || row.workload.node_id)}</span>
        ${StatusBadge(status)}
      </div>
      <div class="runtime-details">
        <span><strong>Ports</strong>${PortPills(row.workload.node_id, ports)}</span>
        <span><strong>Data path</strong><code class="muted-code">${escapeHtml(dataPath)}</code></span>
      </div>
      <div class="actions runtime-actions">
        ${row.url ? ActionButton(state.selectedNodeRedWorkloadId === row.workload.workload_id ? "Close Node-RED" : "Open Node-RED", { "data-open-nodered": row.url, "data-nodered-workload": row.workload.workload_id, "data-nodered-title": row.workload.name }) : `<span class="empty">No Node-RED port mapping found.</span>`}
        ${ActionButton(flowToggleLabel(row.workload.workload_id), { "data-show-nodered-flows": row.workload.workload_id }, "secondary")}
        ${ActionButton("Start", { "data-flow-node": row.workload.node_id, "data-flow-container": row.workload.desired_state?.container_name || row.workload.slug, "data-flow-action": "start" }, "secondary")}
        ${ActionButton("Stop", { "data-flow-node": row.workload.node_id, "data-flow-container": row.workload.desired_state?.container_name || row.workload.slug, "data-flow-action": "stop" }, "secondary")}
        ${ActionButton("Restart", { "data-flow-node": row.workload.node_id, "data-flow-container": row.workload.desired_state?.container_name || row.workload.slug, "data-flow-action": "restart" }, "secondary")}
      </div>
      ${state.selectedFlowWorkloadId === row.workload.workload_id ? renderNodeRedFlowDetail(row.workload) : ""}
      ${state.selectedNodeRedWorkloadId === row.workload.workload_id ? renderInlineNodeRedFrame(row) : ""}
    </div>
  `;
}

async function toggleNodeRedFlowDetail(workloadId) {
  if (state.selectedFlowWorkloadId === workloadId) {
    state.selectedFlowWorkloadId = null;
    state.selectedWorkloadFlows = null;
    state.loadingFlowWorkloadId = null;
    renderNodeRedFlows();
    return;
  }
  if (state.selectedNodeRedWorkloadId === workloadId) disconnectNodeRedFrame();
  await loadNodeRedFlowDetail(workloadId);
}

async function loadNodeRedFlowDetail(workloadId) {
  const workload = state.workloads.find((item) => item.workload_id === workloadId);
  const key = `nodered-flows:${workloadId}`;
  state.selectedFlowWorkloadId = workloadId;
  state.selectedWorkloadFlows = null;
  state.loadingFlowWorkloadId = workloadId;
  beginBusy(key, "Loading Node-RED flows...");
  renderNodeRedFlowDetail();
  renderNodeRedFlows();
  try {
    state.selectedWorkloadFlows = await api(`/api/workloads/${workloadId}/nodered/flows`);
    renderNodeRedFlows();
  } catch (error) {
    state.selectedWorkloadFlows = { error: error.message, flows: [] };
    renderNodeRedFlows();
    message(error.message, true);
  } finally {
    state.loadingFlowWorkloadId = null;
    endBusy(key);
    renderNodeRedFlows();
  }
}

function flowToggleLabel(workloadId) {
  if (state.loadingFlowWorkloadId === workloadId) return "Loading...";
  return state.selectedFlowWorkloadId === workloadId ? "Hide Flows" : "Show Flows";
}

function renderNodeRedFlowDetail(workload) {
  workload = workload || state.workloads.find((item) => item.workload_id === state.selectedFlowWorkloadId);
  if (!workload) return "";
  if (!state.selectedWorkloadFlows || state.loadingFlowWorkloadId === workload.workload_id) {
    return `<div class="inline-flow-list loading-panel"><span class="spinner"></span><p class="empty">Loading flows for ${escapeHtml(workload.name)}...</p></div>`;
  }
  if (state.selectedWorkloadFlows.error) {
    return `<div class="inline-flow-list"><p class="empty">${escapeHtml(state.selectedWorkloadFlows.error)}</p></div>`;
  }
  const flows = state.selectedWorkloadFlows.flows || [];
  return `
    <div class="inline-flow-list">
      <div class="flow-list-header">
        <div>
          <strong>${escapeHtml(workload.name)}</strong>
          <span>${flows.length} flow tabs</span>
        </div>
        <div class="actions">
          <button class="inline-action secondary" data-nodered-runtime="${escapeHtml(workload.workload_id)}">Enable Node-RED Controls</button>
          <button class="inline-action secondary" data-nodered-disable-flows="${escapeHtml(workload.workload_id)}" data-start-after-disable="false">Disable Flows</button>
          <button class="inline-action danger" data-nodered-disable-flows="${escapeHtml(workload.workload_id)}">Disable Flows + Start</button>
        </div>
      </div>
      ${flows.length ? flows.map((flow) => `
        <div class="mini-card">
          <h3>${escapeHtml(flow.label || flow.id)}</h3>
          <p><span class="status-pill ${escapeHtml(flowRuntimeStatusClass(flow, workload))}">Status: ${escapeHtml(flowRuntimeStatus(flow, workload))}</span></p>
          <p>File state: ${flow.disabled ? "disabled" : "enabled"}</p>
          <p>Nodes: ${escapeHtml(flow.node_count)}</p>
          <p>Credentials: ${escapeHtml(flow.credential_count)}</p>
          <div class="actions">
            <button class="inline-action ${flow.disabled ? "" : "secondary"}" data-flow-state="${escapeHtml(flow.id)}" data-flow-disabled="${flow.disabled ? "false" : "true"}">${flow.disabled ? "Enable Flow" : "Disable Flow"}</button>
            <button class="inline-action" data-save-flow="${escapeHtml(flow.id)}">Save to Hub</button>
          </div>
        </div>
      `).join("") : `<p class="empty">No flows.json tabs found.</p>`}
    </div>
  `;
}

async function saveFlowToHub(workloadId, flowId) {
  const workload = state.workloads.find((item) => item.workload_id === workloadId);
  const key = `save-flow:${workloadId}:${flowId}`;
  beginBusy(key, "Saving flow to Hub...");
  openCommandLog(`Save flow to Hub: ${workload?.name || workloadId}`);
  appendCommandLog("Request", { workload_id: workloadId, flow_id: flowId });
  try {
    const result = await api("/api/flow-packages/from-workload", {
      method: "POST",
      body: JSON.stringify({ workload_id: workloadId, flow_id: flowId }),
    });
    finishCommandLog(true, result);
    message(`Saved flow package: ${result.package.name} v${result.version.version}`);
    await loadAll();
  } catch (error) {
    finishCommandLog(false, error.detail || error.message);
    message(error.message, true);
  } finally {
    endBusy(key);
  }
}

async function setFlowState(workloadId, flowId, disabled, button = null) {
  const workload = state.workloads.find((item) => item.workload_id === workloadId);
  const action = disabled ? "Disable" : "Enable";
  if (!confirm(`${action} this flow in ${workload?.name || "Node-RED"}? This writes flows.json; restart is required before Node-RED runtime/editor reflects it.`)) return;
  const key = `flow-state:${workloadId}:${flowId}`;
  const releaseButton = setButtonBusy(button, `${action}...`);
  beginBusy(key, `${action} Node-RED flow...`);
  openCommandLog(`${action} flow: ${workload?.name || workloadId}`);
  appendCommandLog("Request", { workload_id: workloadId, flow_id: flowId, disabled });
  try {
    const result = await api(`/api/workloads/${workloadId}/nodered/flows/${flowId}/state`, {
      method: "POST",
      body: JSON.stringify({ disabled }),
    });
    finishCommandLog(true, result);
    message(`Flow ${disabled ? "disabled" : "enabled"}. Restart Node-RED before the editor/runtime reflects it.`);
    await refreshSelectedFlowDetail();
    renderNodeRedFlows();
  } catch (error) {
    finishCommandLog(false, error.detail || error.message);
    message(error.message, true);
  } finally {
    endBusy(key);
    releaseButton();
  }
}

function renderHubFlowLibrary() {
  const target = document.getElementById("hub-flow-library");
  if (!target) return;
  const noderedTargets = state.workloads.filter((workload) => workload.workload_type === "nodered");
  if (!state.flowPackages.length) {
    target.innerHTML = `<div class="flow-empty-state">No Hub flow packages yet. Save a flow from a Node-RED runtime to build the Hub Flow Library.</div>`;
    return;
  }
  target.innerHTML = state.flowPackages.map((item) => {
    const latest = item.versions?.[0];
    const expanded = Boolean(state.expandedFlowPackages[item.flow_package_id]);
    return `
      <div class="flow-package-card">
        <button class="flow-package-header" data-toggle-flow-package="${escapeHtml(item.flow_package_id)}" type="button">
          <span class="runtime-title">${expanded ? "v" : ">"} ${escapeHtml(item.name)}</span>
          ${StatusBadge("created", `v${latest?.version || "n/a"}`)}
        </button>
        <div class="flow-package-meta">
          <span>Source: ${escapeHtml(sourceWorkloadName(item.source_workload_id))}</span>
          <span>Updated: ${escapeHtml(sgTime(item.updated_at) || "n/a")}</span>
        </div>
        ${expanded ? `
          <div class="deploy-target-title">
            <strong>Deploy targets</strong>
            <span data-flow-target-count="${escapeHtml(item.flow_package_id)}">0 selected</span>
          </div>
          <div class="flow-target-list">
            ${noderedTargets.length ? noderedTargets.map((workload) => renderFlowDeployTarget(item.flow_package_id, workload)).join("") : `<p class="empty">No Node-RED targets.</p>`}
          </div>
          ${renderFlowCompatibilityResults(item.flow_package_id)}
          ${renderFlowDeployResults(item.flow_package_id)}
          <div class="actions flow-package-actions">
            ${ActionButton("Check Compatibility", { "data-check-flow-compat": item.flow_package_id }, "secondary")}
            <button class="inline-action action-button" data-deploy-flow-package="${escapeHtml(item.flow_package_id)}" type="button" disabled>Deploy to selected</button>
            <span class="action-spacer"></span>
            ${ActionButton("Rename", { "data-rename-flow-package": item.flow_package_id }, "secondary")}
            ${ActionButton("Delete", { "data-delete-flow-package": item.flow_package_id }, "danger")}
          </div>
        ` : ""}
      </div>
    `;
  }).join("");
  document.querySelectorAll("[data-toggle-flow-package]").forEach((button) => {
    button.addEventListener("click", () => {
      const id = button.dataset.toggleFlowPackage;
      state.expandedFlowPackages[id] = !state.expandedFlowPackages[id];
      renderHubFlowLibrary();
    });
  });
  document.querySelectorAll("[data-deploy-flow-package]").forEach((button) => {
    button.addEventListener("click", () => deployFlowPackage(button.dataset.deployFlowPackage));
  });
  document.querySelectorAll("[data-flow-target]").forEach((checkbox) => {
    checkbox.addEventListener("change", () => updateFlowDeployButton(checkbox.dataset.flowTarget));
    updateFlowDeployButton(checkbox.dataset.flowTarget);
  });
  document.querySelectorAll("[data-rename-flow-package]").forEach((button) => {
    button.addEventListener("click", () => renameFlowPackage(button.dataset.renameFlowPackage));
  });
  document.querySelectorAll("[data-check-flow-compat]").forEach((button) => {
    button.addEventListener("click", () => checkFlowCompatibility(button.dataset.checkFlowCompat));
  });
  document.querySelectorAll("[data-delete-flow-package]").forEach((button) => {
    button.addEventListener("click", () => deleteFlowPackage(button.dataset.deleteFlowPackage));
  });
  document.querySelectorAll("[data-restart-flow-target]").forEach((button) => {
    button.addEventListener("click", async () => {
      const workload = state.workloads.find((item) => item.workload_id === button.dataset.restartFlowTarget);
      if (!workload) return;
      await runContainerCommand(workload.node_id, workload.desired_state?.container_name || workload.slug, "restart", button, async () => {
        await loadAll();
      });
    });
  });
}

function updateFlowDeployButton(flowPackageId) {
  const button = document.querySelector(`[data-deploy-flow-package="${CSS.escape(flowPackageId)}"]`);
  const count = selectedFlowTargetIds(flowPackageId).length;
  const countLabel = document.querySelector(`[data-flow-target-count="${CSS.escape(flowPackageId)}"]`);
  if (countLabel) countLabel.textContent = `${count} selected`;
  if (!button) return;
  button.disabled = count === 0;
  button.textContent = count ? `Deploy to selected (${count})` : "Deploy to selected";
}

function renderFlowDeployTarget(flowPackageId, workload) {
  const status = workloadRuntimeStatus(workload);
  const compat = (state.flowCompatibility[flowPackageId]?.results || []).find((item) => item.workload_id === workload.workload_id);
  const targetName = workload.desired_state?.container_name || workload.name || workload.slug;
  return `
    <label class="flow-target-option">
      <input type="checkbox" data-flow-target="${escapeHtml(flowPackageId)}" value="${escapeHtml(workload.workload_id)}" />
      <span class="deploy-target-main">
        <strong>${escapeHtml(targetName)}</strong>
        <small>${escapeHtml(nodeName(workload.node_id))}</small>
      </span>
      <span class="deploy-target-status">
        ${StatusBadge(status)}
        ${compat ? StatusBadge(compat.status, compat.status) : StatusBadge("unknown", "Unknown")}
        ${compat?.missing_node_types?.length ? `<small>Missing: ${escapeHtml(compat.missing_node_types.join(", "))}</small>` : ""}
      </span>
    </label>
  `;
}

function renderFlowCompatibilityResults(flowPackageId) {
  const result = state.flowCompatibility[flowPackageId];
  if (!result) return "";
  return `
    <div class="flow-inline-result">
      <div class="flow-result-header">
        <strong>Compatibility</strong>
        ${StatusBadge(result.status || "unknown", result.status || "Unknown")}
      </div>
      <span>Required node types: ${escapeHtml((result.required_node_types || []).join(", ") || "none")}</span>
      ${(result.results || []).map((row) => `
        <div class="flow-result-row ${row.status === "compatible" ? "success-result" : "error-result"}">
          <div class="container-entry-title">
            <strong>${escapeHtml(sourceWorkloadName(row.workload_id))}</strong>
            ${StatusBadge(row.status || "unknown", row.status || "Unknown")}
          </div>
          ${row.missing_node_types?.length ? `<span>Missing: ${escapeHtml(row.missing_node_types.join(", "))}</span>` : `<span>Required types look available.</span>`}
        </div>
      `).join("")}
    </div>
  `;
}

function renderFlowDeployResults(flowPackageId) {
  const result = state.flowDeployResults[flowPackageId];
  if (!result) return "";
  const rows = result.results || [];
  return `
    <div class="flow-inline-result">
      <div class="flow-result-header"><strong>Latest deploy result</strong></div>
      ${rows.length ? rows.map((row) => renderFlowDeployResultRow(row)).join("") : `<p class="empty">No target results.</p>`}
    </div>
  `;
}

function renderFlowDeployResultRow(row) {
  const workload = state.workloads.find((item) => item.workload_id === row.workload_id);
  const edge = row.edge_result || {};
  const success = row.status === "deployed";
  const backup = edge.flow_backup || "n/a";
  const restartRequired = Boolean(edge.restart_required);
  return `
    <div class="flow-result-row flow-deploy-result ${success ? "success-result" : "error-result"}">
      <div class="container-entry-title">
        <strong>${escapeHtml(workload?.name || row.workload_id)}</strong>
        ${StatusBadge(row.status)}
      </div>
      <span>Edge: ${escapeHtml(nodeName(workload?.node_id || row.node_id))}</span>
      ${success ? `<span>Flow: ${escapeHtml(edge.label || "n/a")} (${edge.disabled ? "disabled" : "enabled"})</span>` : `<span>Error: ${escapeHtml(typeof row.error === "string" ? row.error : JSON.stringify(row.error))}</span>`}
      ${success ? `<span>Backup: ${escapeHtml(backup)}</span>` : ""}
      ${success ? `<span>Restart required: ${restartRequired ? "yes" : "no"}</span>` : ""}
      ${success && restartRequired && workload ? `<div class="actions"><button class="inline-action" data-restart-flow-target="${escapeHtml(workload.workload_id)}">Restart Container</button></div>` : ""}
    </div>
  `;
}

function selectedFlowTargetIds(flowPackageId) {
  return Array.from(document.querySelectorAll(`[data-flow-target="${CSS.escape(flowPackageId)}"]:checked`)).map((checkbox) => checkbox.value);
}

async function checkFlowCompatibility(flowPackageId) {
  const targetIds = selectedFlowTargetIds(flowPackageId);
  if (!targetIds.length) {
    message("Select at least one target Node-RED container.", true);
    return;
  }
  const key = `flow-compat:${flowPackageId}`;
  beginBusy(key, "Checking flow compatibility...");
  try {
    const result = await api(`/api/flow-packages/${flowPackageId}/compatibility`, {
      method: "POST",
      body: JSON.stringify({ target_workload_ids: targetIds }),
    });
    state.flowCompatibility[flowPackageId] = result;
    message(result.status === "compatible" ? "Flow compatibility check passed." : "Flow compatibility warning. Review missing node types.");
    renderHubFlowLibrary();
  } catch (error) {
    message(error.message, true);
  } finally {
    endBusy(key);
  }
}

async function deployFlowPackage(flowPackageId) {
  const item = state.flowPackages.find((flowPackage) => flowPackage.flow_package_id === flowPackageId);
  const targetIds = selectedFlowTargetIds(flowPackageId);
  if (!targetIds.length) {
    message("Select at least one target Node-RED container.", true);
    return;
  }
  if (!confirm(`Deploy ${item?.name || "this flow"} to ${targetIds.length} target container${targetIds.length === 1 ? "" : "s"}? It will be written disabled. Restart is manual.`)) return;
  const key = `deploy-flow-package:${flowPackageId}`;
  beginBusy(key, "Deploying flow package...");
  openCommandLog(`Deploy flow package: ${item?.name || flowPackageId}`);
  appendCommandLog("Request", { flow_package_id: flowPackageId, target_workload_ids: targetIds, disable_on_deploy: true });
  try {
    const result = await api(`/api/flow-packages/${flowPackageId}/deploy`, {
      method: "POST",
      body: JSON.stringify({ target_workload_ids: targetIds, overwrite: true, disable_on_deploy: true }),
    });
    state.flowDeployResults[flowPackageId] = result;
    finishCommandLog(true, result);
    const failed = (result.results || []).filter((item) => item.status === "failed").length;
    message(failed ? `Flow deploy completed with ${failed} failed target${failed === 1 ? "" : "s"}.` : "Flow package written disabled. Restart target Node-RED before it appears in the editor.");
    await loadAll();
  } catch (error) {
    finishCommandLog(false, error.detail || error.message);
    message(error.message, true);
  } finally {
    endBusy(key);
  }
}

async function renameFlowPackage(flowPackageId) {
  const item = state.flowPackages.find((flowPackage) => flowPackage.flow_package_id === flowPackageId);
  const name = prompt("Hub flow package name", item?.name || "");
  if (name === null) return;
  const trimmed = name.trim();
  if (!trimmed) {
    message("Flow package name cannot be empty.", true);
    return;
  }
  const key = `rename-flow-package:${flowPackageId}`;
  beginBusy(key, "Renaming Hub flow package...");
  openCommandLog(`Rename Hub flow package: ${item?.name || flowPackageId}`);
  appendCommandLog("Request", { flow_package_id: flowPackageId, name: trimmed });
  try {
    const result = await api(`/api/flow-packages/${flowPackageId}`, {
      method: "PATCH",
      body: JSON.stringify({ name: trimmed }),
    });
    finishCommandLog(true, result);
    message("Hub flow package renamed.");
    await loadAll();
  } catch (error) {
    finishCommandLog(false, error.detail || error.message);
    message(error.message, true);
  } finally {
    endBusy(key);
  }
}

async function deleteFlowPackage(flowPackageId) {
  const item = state.flowPackages.find((flowPackage) => flowPackage.flow_package_id === flowPackageId);
  if (!confirm(`Delete ${item?.name || "this flow"} from Hub Flow Library? This does not remove flows already deployed to Edge containers.`)) return;
  const key = `delete-flow-package:${flowPackageId}`;
  beginBusy(key, "Deleting Hub flow package...");
  openCommandLog(`Delete Hub flow package: ${item?.name || flowPackageId}`);
  appendCommandLog("Request", { flow_package_id: flowPackageId });
  try {
    const result = await api(`/api/flow-packages/${flowPackageId}`, { method: "DELETE" });
    finishCommandLog(true, result);
    delete state.expandedFlowPackages[flowPackageId];
    message("Hub flow package deleted.");
    await loadAll();
  } catch (error) {
    finishCommandLog(false, error.detail || error.message);
    message(error.message, true);
  } finally {
    endBusy(key);
  }
}

function sourceWorkloadName(workloadId) {
  return state.workloads.find((workload) => workload.workload_id === workloadId)?.name || workloadId || "n/a";
}

function nodeName(nodeId) {
  return state.nodes.find((node) => node.node_id === nodeId)?.node_name || nodeId || "n/a";
}

function workloadRuntimeStatus(workload) {
  const live = state.edgeLive.find((item) => item.node_id === workload.node_id);
  const containers = live?.containers?.containers || [];
  const container = containers.find((item) => {
    const name = containerName(item);
    return name === workload.desired_state?.container_name || name === workload.slug || name === workload.name;
  });
  return container ? containerStatus(container) : workloadStatus(workload);
}

function flowRuntimeStatus(flow, workload) {
  const runtimeStatus = workloadRuntimeStatus(workload).toLowerCase();
  if (flow.disabled) return "disabled";
  if (runtimeStatus.includes("running") || runtimeStatus.includes("up")) return "running";
  return "not running";
}

function flowRuntimeStatusClass(flow, workload) {
  const status = flowRuntimeStatus(flow, workload);
  if (status === "running") return "running";
  if (status === "disabled") return "stopped";
  return "unknown";
}

function renderInlineNodeRedFrame(row) {
  return `
    <div class="inline-nodered-panel">
      <div class="flow-list-header">
        <div>
          <strong>${escapeHtml(row.workload.name)}</strong>
          <span>${escapeHtml(row.url)}</span>
        </div>
        <div class="actions">
          <a class="inline-link" href="${escapeHtml(row.url)}" target="_blank" rel="noreferrer">Open in new tab</a>
          <button class="inline-action secondary" data-close-nodered-frame type="button">Close</button>
        </div>
      </div>
      <iframe class="nodered-frame" src="${escapeHtml(row.url)}" title="Node-RED editor"></iframe>
    </div>
  `;
}

function toggleNodeRedFrame(url, title, workloadId) {
  if (state.selectedNodeRedWorkloadId === workloadId) {
    disconnectNodeRedFrame();
    renderNodeRedFlows();
    return;
  }
  if (state.selectedFlowWorkloadId === workloadId) {
    state.selectedFlowWorkloadId = null;
    state.selectedWorkloadFlows = null;
    state.loadingFlowWorkloadId = null;
  }
  state.selectedNodeRedUrl = url;
  state.selectedNodeRedTitle = title;
  state.selectedNodeRedWorkloadId = workloadId;
  renderNodeRedFlows();
}

function renderSnapshots() {
  const target = document.getElementById("snapshot-list");
  if (!target) return;
  const validIds = new Set(state.snapshots.map((snapshot) => snapshot.snapshot_id));
  for (const snapshotId of Object.keys(state.selectedSnapshots)) {
    if (!validIds.has(snapshotId)) delete state.selectedSnapshots[snapshotId];
  }
  const selectedIds = Object.keys(state.selectedSnapshots).filter((snapshotId) => state.selectedSnapshots[snapshotId]);
  const groups = state.snapshots.reduce((acc, snapshot) => {
    const node = state.nodes.find((item) => item.node_id === snapshot.node_id);
    const key = snapshot.node_id || "unknown";
    if (!acc[key]) acc[key] = { node, snapshots: [] };
    acc[key].snapshots.push(snapshot);
    return acc;
  }, {});

  target.innerHTML = `
    <div class="snapshot-toolbar">
      <span>${selectedIds.length} selected</span>
      <button class="inline-action secondary" data-select-all-snapshots> Select all</button>
      <button class="inline-action secondary" data-clear-snapshots>Clear</button>
      <button class="inline-action danger" data-delete-selected-snapshots ${selectedIds.length ? "" : "disabled"}>Delete selected</button>
    </div>
    ${state.snapshots.length ? Object.entries(groups).map(([nodeId, group]) => `
      <div class="edge-group snapshot-group">
        <button class="edge-group-header" data-toggle-edge="snapshots-${escapeHtml(nodeId)}" type="button">
          <span>${state.collapsedEdges[`snapshots-${nodeId}`] ? ">" : "v"} ${escapeHtml(group.node?.node_name || nodeId)}</span>
          <span>${group.snapshots.length} snapshots</span>
        </button>
        <div class="${state.collapsedEdges[`snapshots-${nodeId}`] ? "hidden" : "edge-group-body"}">
          <div class="snapshot-group-actions">
            <button class="inline-action secondary" data-select-host-snapshots="${escapeHtml(nodeId)}">Select host</button>
            <button class="inline-action secondary" data-clear-host-snapshots="${escapeHtml(nodeId)}">Clear host</button>
          </div>
          <div class="card-grid">
            ${group.snapshots.map(renderSnapshotCard).join("")}
          </div>
        </div>
      </div>
    `).join("") : `<p class="empty">No snapshots yet.</p>`}
  `;

  document.querySelectorAll("[data-toggle-edge^='snapshots-']").forEach((button) => {
    button.addEventListener("click", () => {
      const key = button.dataset.toggleEdge;
      state.collapsedEdges[key] = !state.collapsedEdges[key];
      renderSnapshots();
    });
  });
  document.querySelectorAll("[data-snapshot-check]").forEach((checkbox) => {
    checkbox.addEventListener("change", () => {
      state.selectedSnapshots[checkbox.dataset.snapshotCheck] = checkbox.checked;
      renderSnapshots();
    });
  });
  document.querySelector("[data-select-all-snapshots]")?.addEventListener("click", () => {
    state.snapshots.forEach((snapshot) => { state.selectedSnapshots[snapshot.snapshot_id] = true; });
    renderSnapshots();
  });
  document.querySelector("[data-clear-snapshots]")?.addEventListener("click", () => {
    state.selectedSnapshots = {};
    renderSnapshots();
  });
  document.querySelectorAll("[data-select-host-snapshots]").forEach((button) => {
    button.addEventListener("click", () => {
      state.snapshots.filter((snapshot) => snapshot.node_id === button.dataset.selectHostSnapshots)
        .forEach((snapshot) => { state.selectedSnapshots[snapshot.snapshot_id] = true; });
      renderSnapshots();
    });
  });
  document.querySelectorAll("[data-clear-host-snapshots]").forEach((button) => {
    button.addEventListener("click", () => {
      state.snapshots.filter((snapshot) => snapshot.node_id === button.dataset.clearHostSnapshots)
        .forEach((snapshot) => { delete state.selectedSnapshots[snapshot.snapshot_id]; });
      renderSnapshots();
    });
  });
  document.querySelector("[data-delete-selected-snapshots]")?.addEventListener("click", () => deleteSnapshots(selectedIds));
  document.querySelectorAll("[data-delete-snapshot]").forEach((button) => {
    button.addEventListener("click", () => deleteSnapshots([button.dataset.deleteSnapshot]));
  });
  document.querySelectorAll("[data-rollback-snapshot]").forEach((button) => {
    button.addEventListener("click", async () => {
      const snapshot = state.snapshots.find((item) => item.snapshot_id === button.dataset.rollbackSnapshot);
      if (!confirm(`Rollback ${snapshot?.name || "this workload"} to this snapshot? A pre-rollback snapshot will be created first.`)) return;
      const key = `rollback:${button.dataset.rollbackSnapshot}`;
      const releaseButton = setButtonBusy(button, "Rolling back...");
      beginBusy(key, "Rolling back snapshot...");
      openCommandLog(`Rollback snapshot: ${snapshot?.name || button.dataset.rollbackSnapshot}`);
      appendCommandLog("Request", { snapshot_id: button.dataset.rollbackSnapshot, create_pre_snapshot: true, start_after_restore: true });
      try {
        const result = await api(`/api/workload-snapshots/${button.dataset.rollbackSnapshot}/rollback`, {
          method: "POST",
          body: JSON.stringify({ create_pre_snapshot: true, start_after_restore: true }),
        });
        finishCommandLog(true, result);
        message(`Rollback complete: ${snapshot?.name || "workload"}`);
        await loadAll();
      } catch (error) {
        finishCommandLog(false, error.detail || error.message);
        message(error.message, true);
      } finally {
        endBusy(key);
        releaseButton();
      }
    });
  });
}

function renderSnapshotCard(snapshot) {
  const selected = Boolean(state.selectedSnapshots[snapshot.snapshot_id]);
  const nodeRed = snapshot.metadata_json?.snapshot_manifest?.node_red || {};
  const manifest = snapshot.metadata_json?.snapshot_manifest || {};
  return `
    <div class="node-card snapshot-card">
      <label class="snapshot-select">
        <input type="checkbox" data-snapshot-check="${escapeHtml(snapshot.snapshot_id)}" ${selected ? "checked" : ""} />
        <span>Select</span>
      </label>
      <h3>${escapeHtml(snapshot.name)}</h3>
      <p>Reason: ${escapeHtml(snapshot.reason || "manual")}</p>
      <p>Size: ${escapeHtml(formatBytes(snapshot.file_size))}</p>
      <p>Files: ${escapeHtml(manifest.file_count ?? "n/a")} / ${escapeHtml(formatBytes(manifest.total_uncompressed_bytes))}</p>
      <p>Node-RED: ${escapeHtml(nodeRedSnapshotText(nodeRed))}</p>
      <p>Created: ${escapeHtml(sgTime(snapshot.created_at))}</p>
      <p><code>${escapeHtml(snapshot.checksum_sha256 || "")}</code></p>
      <div class="actions">
        <a class="inline-link" href="/api/workload-snapshots/${escapeHtml(snapshot.snapshot_id)}/download">Download</a>
        <button class="inline-action secondary" data-rollback-snapshot="${escapeHtml(snapshot.snapshot_id)}">Rollback</button>
        <button class="inline-action danger" data-delete-snapshot="${escapeHtml(snapshot.snapshot_id)}">Delete</button>
      </div>
    </div>
  `;
}

function nodeRedSnapshotText(nodeRed) {
  const parts = [
    `${nodeRed.flow_files?.length || 0} flow`,
    `${nodeRed.credential_files?.length || 0} credential`,
    `${nodeRed.settings_files?.length || 0} settings`,
    `${nodeRed.package_files?.length || 0} package`,
    `${nodeRed.context_files?.length || 0} context`,
    `${nodeRed.project_files?.length || 0} project`,
  ];
  return parts.join(", ");
}

async function deleteSnapshots(snapshotIds) {
  const ids = snapshotIds.filter(Boolean);
  if (!ids.length) return;
  if (!confirm(`Delete ${ids.length} snapshot${ids.length === 1 ? "" : "s"} from Hub storage?`)) return;
  const key = `delete-snapshots:${ids.join(",")}`;
  beginBusy(key, "Deleting snapshots...");
  openCommandLog("Delete snapshots");
  appendCommandLog("Request", { snapshot_ids: ids });
  try {
    const result = await api("/api/workload-snapshots/delete", {
      method: "POST",
      body: JSON.stringify({ snapshot_ids: ids }),
    });
    finishCommandLog(true, result);
    ids.forEach((snapshotId) => { delete state.selectedSnapshots[snapshotId]; });
    message(`Deleted ${result.count || ids.length} snapshot${(result.count || ids.length) === 1 ? "" : "s"}.`);
    await loadAll();
  } catch (error) {
    finishCommandLog(false, error.detail || error.message);
    message(error.message, true);
  } finally {
    endBusy(key);
  }
}

async function runContainerCommand(nodeId, container, action, button = null, after = null) {
  const key = `container:${nodeId}:${container}:${action}`;
  const releaseButton = setButtonBusy(button, "Sending...");
  beginBusy(key, `Sending container ${action}...`);
  openCommandLog(`${action} container: ${container}`);
  appendCommandLog("Request", { node_id: nodeId, container_name: container, action });
  try {
    const result = await api(`/api/edge-nodes/${nodeId}/containers/${action}`, {
      method: "POST",
      body: JSON.stringify({ container_name: container }),
    });
    finishCommandLog(true, result);
    message(`Container ${action} command sent.`);
    if (after) await after(result);
  } catch (error) {
    finishCommandLog(false, error.detail || error.message);
    message(error.message, true);
  } finally {
    endBusy(key);
    releaseButton();
  }
}

function disconnectNodeRedFrame() {
  state.selectedNodeRedUrl = null;
  state.selectedNodeRedTitle = null;
  state.selectedNodeRedWorkloadId = null;
}

function isManagedContainer(nodeId, name) {
  return state.workloads.some((workload) => {
    const desired = workload.desired_state || {};
    return workload.node_id === nodeId && (desired.container_name === name || workload.slug === name);
  });
}

function artifactInventoryDeployToHubButton(item) {
  const job = artifactInventoryJob(item);
  if (!job || job.status !== "completed") return "";
  const hasHubCopy = state.artifacts.some((artifact) => artifact.source_job_id === job.job_id);
  if (hasHubCopy) return "";
  if (state.imports[job.job_id]) return "Importing to Hub...";
  return ActionButton("Import to Hub", { "data-import-job": job.job_id });
}

function artifactInventoryJob(item) {
  const sourceJob = item.source_jobs?.[0];
  return sourceJob
    ? state.artifactJobs.find((candidate) => candidate.job_id === sourceJob.job_id)
    : state.artifactJobs.find((candidate) => {
      const images = candidate.container_images || [];
      return images.some((image) => imageArchiveName(image) === item.name);
    });
}

function artifactInventoryInHub(item) {
  const job = artifactInventoryJob(item);
  return Boolean(job && state.artifacts.some((artifact) => artifact.source_job_id === job.job_id));
}

function imageArchiveName(image) {
  return `${String(image).replace(/[/:\\@]/g, "_")}.tar`;
}

function displayArtifactInventoryName(item) {
  if (item.kind !== "Container image archive") {
    return { title: item.name, subtitle: item.path, platform: "unknown" };
  }
  let name = item.name.replace(/\.tar$/i, "");
  name = name.replace(/^docker\.io_/, "");
  const parts = name.split("_");
  const tag = parts.length > 1 ? parts.pop() : "latest";
  return {
    title: parts.join("/") || name,
    subtitle: `tag: ${tag}`,
    platform: item.source_jobs?.[0]?.platform || inferPlatformFromArchiveName(item.name),
  };
}

function inferPlatformFromArchiveName(name) {
  const match = name.match(/_(linux|windows)_(amd64|386|arm64|arm_v7)\.tar$/);
  if (!match) return "unknown";
  return `${match[1]}/${match[2].replace("_", "/")}`;
}

function artifactJobPlatform(job, hubCopy) {
  return job.platform
    || job.manifest_json?.platform
    || hubCopy?.metadata_json?.artifact_job?.platform
    || hubCopy?.metadata_json?.artifact_job?.manifest_json?.platform
    || inferPlatformFromArchiveName(hubCopy?.filename || "")
    || "unknown";
}

function hubArtifactDisplay(artifact) {
  const job = artifact.metadata_json?.artifact_job || {};
  const image = job.manifest_json?.container_images?.[0]?.image
    || job.container_images?.[0]
    || artifact.name;
  return {
    image,
    job: job.job_name || artifact.name,
    platform: job.platform || job.manifest_json?.platform || "unknown",
  };
}

function formatRuntimeImage(image) {
  const parsed = parseRuntimeImage(image);
  return `${parsed.name}:${parsed.tag}`;
}

function parseRuntimeImage(image) {
  const repo = image.Repository || image.repository;
  const tag = image.Tag || image.tag || "latest";
  if (repo) {
    return {
      name: repo,
      tag,
      id: image.ID || image.Id || image.id || "",
    };
  }
  if (Array.isArray(image.Names) && image.Names.length) {
    const value = image.Names[0];
    const index = value.lastIndexOf(":");
    return {
      name: index > -1 ? value.slice(0, index) : value,
      tag: index > -1 ? value.slice(index + 1) : "latest",
      id: image.ID || image.Id || image.id || "",
    };
  }
  return {
    name: image.raw || image.ID || image.Id || "image",
    tag: "",
    id: image.ID || image.Id || image.id || "",
  };
}

function hubTrackedImage(parsed) {
  const edgeRef = parsed.tag ? `${parsed.name}:${parsed.tag}` : parsed.name;
  return state.artifacts.some((artifact) => {
    const image = hubArtifactDisplay(artifact).image;
    return image === edgeRef || image.endsWith(`/${edgeRef}`) || edgeRef.endsWith(`/${image}`);
  });
}

function formatPortMappings(ports) {
  return ports.length
    ? ports.map((p) => `${p.host_port}:${p.container_port}/${p.protocol || "tcp"}`).join(", ")
    : "none";
}

function runtimePortMappings(container) {
  return (container.Ports || container.ports || []).map((port) => ({
    host_port: port.host_port || port.HostPort || port.hostPort,
    container_port: port.container_port || port.ContainerPort || port.containerPort,
    protocol: port.protocol || port.Protocol || "tcp",
  })).filter((port) => port.host_port && port.container_port);
}

function nodeHost(nodeId) {
  const node = state.nodes.find((item) => item.node_id === nodeId);
  try {
    return new URL(node?.edge_api_url || window.location.href).hostname;
  } catch {
    return window.location.hostname;
  }
}

function portLinksForNode(nodeId, ports) {
  const tcpPorts = ports.filter((port) => (port.protocol || "tcp") === "tcp" && port.host_port);
  if (!tcpPorts.length) return "";
  const host = nodeHost(nodeId);
  return `<div class="actions">${tcpPorts.map((port) => `<a class="inline-link" href="http://${escapeHtml(host)}:${escapeHtml(port.host_port)}/" target="_blank" rel="noreferrer">Open ${escapeHtml(port.host_port)}</a>`).join("")}</div>`;
}

function formatBytes(bytes) {
  const value = Number(bytes || 0);
  if (value >= 1024 * 1024 * 1024) return `${(value / 1024 / 1024 / 1024).toFixed(2)} GB`;
  if (value >= 1024 * 1024) return `${(value / 1024 / 1024).toFixed(2)} MB`;
  if (value >= 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${value} B`;
}

document.getElementById("node-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const payload = formData(event.target);
  beginBusy("node-form", "Validating Edge node...");
  setFormBusy(event.target, true, "Validating...");
  try {
    await api("/api/edge-nodes/configure", { method: "POST", body: JSON.stringify(payload) });
    event.target.reset();
    message("Edge node validated and saved.");
    await loadAll();
  } catch (error) {
    message(error.message, true);
  } finally {
    setFormBusy(event.target, false);
    endBusy("node-form");
  }
});

document.getElementById("artifact-job-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const data = formData(event.target);
  beginBusy("artifact-job-form", "Requesting Artifact job...");
  setFormBusy(event.target, true, "Requesting...");
  try {
    const payload = {
      job_name: data.job_name || null,
      image_name: data.image_name,
      container_images: [],
      pip_packages: [],
      platform: data.platform,
      available_platforms: state.requestedImagePlatforms,
      notes: data.notes || null,
    };
    const result = await api("/api/artifact-jobs", { method: "POST", body: JSON.stringify(payload) });
    event.target.reset();
    message(`Artifact job requested: ${result.job_id}`);
    await loadAll();
  } catch (error) {
    message(error.message, true);
  } finally {
    setFormBusy(event.target, false);
    endBusy("artifact-job-form");
  }
});

document.getElementById("container-deploy-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const data = formData(event.target);
  let ports = [];
  try {
    ports = collectPortRows();
  } catch (error) {
    message(error.message, true);
    return;
  }
  let environment = {};
  try {
    environment = environmentFromText(data.environment);
  } catch (error) {
    message(error.message, true);
    return;
  }
  const payload = {
    node_id: data.node_id,
    artifact_id: data.artifact_id,
    container_name: data.container_name,
    workload_type: data.workload_type,
    runtime_type: data.runtime_type,
    ports,
    host_data_path: data.host_data_path || null,
    environment,
    restart_policy: data.restart_policy,
    start_after_deploy: true,
    force: checkboxValue(event.target, "force"),
  };
  beginBusy("container-deploy", "Deploying container...");
  setFormBusy(event.target, true, "Deploying...");
  openCommandLog(`Deploy container: ${payload.container_name}`);
  appendCommandLog("Request", payload);
  try {
    const result = await api("/api/containers/deploy", { method: "POST", body: JSON.stringify(payload) });
    finishCommandLog(true, result);
    message(`Container deployed: ${result.name}`);
    document.getElementById("container-deploy-form").classList.add("hidden");
    await loadAll();
    if (state.selectedNodeId === data.node_id) await selectNode(data.node_id, { toggle: false });
  } catch (error) {
    finishCommandLog(false, error.detail || error.message);
    message(error.message, true);
  } finally {
    setFormBusy(event.target, false);
    endBusy("container-deploy");
  }
});

document.getElementById("container-action-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const data = formData(event.target);
  beginBusy("container-action-form", "Sending container command...");
  setFormBusy(event.target, true, "Sending...");
  openCommandLog(`${data.action} container: ${data.container_name}`);
  appendCommandLog("Request", { node_id: data.node_id, container_name: data.container_name, action: data.action });
  try {
    const result = await api(`/api/edge-nodes/${data.node_id}/containers/${data.action}`, {
      method: "POST",
      body: JSON.stringify({ container_name: data.container_name }),
    });
    finishCommandLog(true, result);
    message(`Container ${data.action} command sent.`);
  } catch (error) {
    finishCommandLog(false, error.detail || error.message);
    message(error.message, true);
  } finally {
    setFormBusy(event.target, false);
    endBusy("container-action-form");
  }
});

document.getElementById("deployment-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const data = formData(event.target);
  beginBusy("deployment-form", "Creating deployment record...");
  setFormBusy(event.target, true, "Creating...");
  try {
    await api("/api/deployments", {
      method: "POST",
      body: JSON.stringify({
        workload_id: data.workload_id,
        deployment_type: data.deployment_type,
        bundle: JSON.parse(data.bundle || "{}"),
      }),
    });
    event.target.reset();
    message("Deployment record created.");
    await loadAll();
  } catch (error) {
    message(error.message, true);
  } finally {
    setFormBusy(event.target, false);
    endBusy("deployment-form");
  }
});

document.getElementById("test-artifact-url").addEventListener("click", async () => {
  const button = document.getElementById("test-artifact-url");
  const releaseButton = setButtonBusy(button, "Testing...");
  beginBusy("test-artifact-url", "Testing Artifact Server...");
  try {
    const artifact_server_url = document.getElementById("artifact-server-url").value;
    const result = await api("/api/settings/test-artifact", {
      method: "POST",
      body: JSON.stringify({ artifact_server_url }),
    });
    renderArtifactConnection(result.url, "connected", `${result.response.service || "Artifact Server"} at ${result.url}`);
    message(`Artifact Server OK: ${result.response.service || result.url}`);
  } catch (error) {
    renderArtifactConnection(artifact_server_url, "unavailable", error.message);
    message(error.message, true);
  } finally {
    endBusy("test-artifact-url");
    releaseButton();
  }
});

document.getElementById("settings-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const payload = formData(event.target);
  beginBusy("settings-form", "Saving Hub settings...");
  setFormBusy(event.target, true, "Saving...");
  try {
    await api("/api/settings", { method: "PUT", body: JSON.stringify(payload) });
    message("Hub settings saved.");
    await loadAll();
    await testCurrentArtifactConnection(payload.artifact_server_url);
  } catch (error) {
    message(error.message, true);
  } finally {
    setFormBusy(event.target, false);
    endBusy("settings-form");
  }
});

applySidebarState();
updateHeaderClock();
showView(pathViews[window.location.pathname] || "dashboard", { push: false });
loadAll();
