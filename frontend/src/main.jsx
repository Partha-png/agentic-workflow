import React from "react";
import { createRoot } from "react-dom/client";
import {
  addEdge, Background, Controls, Handle, Position, ReactFlow, ReactFlowProvider,
  useEdgesState, useNodesState, useReactFlow,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import "./style.css";

const API_ROOT = `${import.meta.env.VITE_API_BASE_URL || "/api"}/v1`;
const STARTER_NODE = { id: crypto.randomUUID(), type: "trigger.manual", label: "Manual trigger", position: { x: 220, y: 180 }, config: {} };
const PALETTE_NODES = [
  { type: "trigger.manual", label: "Manual trigger" },
  { type: "trigger.webhook", label: "Webhook trigger" },
  { type: "ai.generate", label: "AI generate" },
  { type: "ai.classify", label: "AI classify" },
  { type: "ai.summarize", label: "AI summarize" },
  { type: "ai.extract", label: "AI extract" },
  { type: "logic.condition", label: "Condition" },
  { type: "integration.http", label: "HTTP request" },
  { type: "output.log", label: "Output" },
];

function buildWorkflowGraph(nodes, edges) {
  return {
    nodes: nodes.map((node) => ({
      id: node.id,
      type: node.data.nodeType,
      label: node.data.label,
      position: node.position,
      config: node.data.config || {},
    })),
    edges: edges.map((edge) => ({
      id: edge.id,
      source: edge.source,
      target: edge.target,
      sourceHandle: edge.sourceHandle,
      targetHandle: edge.targetHandle,
    })),
  };
}

function workflowSnapshot(name, description, nodes, edges) {
  return JSON.stringify({
    name,
    description: description || "",
    graph: buildWorkflowGraph(nodes, edges),
  });
}

function formatNodeOutput(value) {
  return typeof value === "string" ? value : JSON.stringify(value, null, 2);
}

async function apiRequest(path, { method = "GET", body, token, allowErrorResponse = false } = {}) {
  const headers = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  if (token) headers.authorization = `Bearer ${token}`;
  const response = await fetch(`${API_ROOT}${path}`, {
    method, headers, credentials: "include", cache: "no-store",
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok && !allowErrorResponse) throw new Error(result.error?.message || `Request failed (${response.status})`);
  return result.data;
}

function WorkflowNode({ data, selected }) {
  return <div className={`flow-node ${selected ? "selected" : ""}`}>
    <Handle type="target" position={Position.Left} />
    <span className="node-type">{data.nodeType}</span><strong>{data.label || "Workflow node"}</strong>
    {data.nodeType === "logic.condition" ? <>
      <Handle id="true" type="source" position={Position.Right} style={{ top: "35%", background: "#23845b" }} />
      <Handle id="false" type="source" position={Position.Right} style={{ top: "70%", background: "#b84c56" }} />
    </> : <Handle type="source" position={Position.Right} />}
  </div>;
}
const nodeTypes = { workflow: WorkflowNode };

function AuthScreen({ onAuthenticated }) {
  const [mode, setMode] = React.useState("login");
  const [form, setForm] = React.useState({ name: "", email: "", password: "" });
  const [error, setError] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  async function submit(event) {
    event.preventDefault(); setBusy(true); setError("");
    try {
      const result = await apiRequest(`/auth/${mode === "register" ? "register" : "login"}`, {
        method: "POST",
        body: mode === "register" ? form : { email: form.email, password: form.password },
      });
      onAuthenticated(result.accessToken, result.user);
    } catch (requestError) { setError(requestError.message); }
    finally { setBusy(false); }
  }

  return <main className="auth-page"><form className="auth-card" onSubmit={submit}>
    <p className="eyebrow">AI Workflow Platform</p>
    <h1>{mode === "login" ? "Welcome back" : "Create your account"}</h1>
    <p className="muted">Sign in to design and save workflows.</p>
    {mode === "register" && <label>Name<input required maxLength="100" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></label>}
    <label>Email<input type="email" required value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} /></label>
    <label>Password<input type="password" minLength="8" required value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} /></label>
    {error && <p className="error-message" role="alert">{error}</p>}
    <button className="primary-button" disabled={busy}>{busy ? "Please wait…" : mode === "login" ? "Sign in" : "Register"}</button>
    <button className="text-button" type="button" onClick={() => { setMode(mode === "login" ? "register" : "login"); setError(""); }}>
      {mode === "login" ? "New here? Create an account" : "Already registered? Sign in"}
    </button>
  </form></main>;
}

function Editor({ token, user, onLogout }) {
  const [workflows, setWorkflows] = React.useState([]);
  const [workflowId, setWorkflowId] = React.useState(null);
  const [workflowName, setWorkflowName] = React.useState("Untitled workflow");
  const [description, setDescription] = React.useState("");
  const [nodes, setNodes, onNodesChange] = useNodesState([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState([]);
  const [selectedNodeId, setSelectedNodeId] = React.useState(null);
  const [notice, setNotice] = React.useState("");
  const [error, setError] = React.useState("");
  const [loading, setLoading] = React.useState(true);
  const [executionResult, setExecutionResult] = React.useState(null);
  const [savedSnapshot, setSavedSnapshot] = React.useState(null);
  const [webhookUrls, setWebhookUrls] = React.useState([]);
  const [isRunning, setIsRunning] = React.useState(false);
  const [triggerInputText, setTriggerInputText] = React.useState("{}");
  const [aiProviderKeyConfigured, setAiProviderKeyConfigured] = React.useState(false);
  const [aiProviderKeyInput, setAiProviderKeyInput] = React.useState("");
  const [aiProviderKeyBusy, setAiProviderKeyBusy] = React.useState(false);
  const [aiProviderKeyMessage, setAiProviderKeyMessage] = React.useState("");

  React.useEffect(() => {
    if (executionResult && savedSnapshot && workflowSnapshot(workflowName, description, nodes, edges) !== savedSnapshot) {
      setExecutionResult(null);
    }
  }, [executionResult, savedSnapshot, workflowName, description, nodes, edges]);

  React.useEffect(() => {
    let active = true;
    apiRequest("/workflows", { token })
      .then(({ workflows: saved }) => { if (active) setWorkflows(saved); })
      .catch((requestError) => { if (active) setError(requestError.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [token]);

  React.useEffect(() => {
    let active = true;
    apiRequest("/integrations/ai-provider-key", { token })
      .then(({ configured }) => { if (active) setAiProviderKeyConfigured(configured); })
      .catch((requestError) => { if (active) setAiProviderKeyMessage(requestError.message); });
    return () => { active = false; };
  }, [token]);

  async function saveAiProviderKey() {
    if (aiProviderKeyInput.trim().length < 16) {
      setAiProviderKeyMessage("Enter a valid Hugging Face access token.");
      return;
    }
    setAiProviderKeyBusy(true); setAiProviderKeyMessage("");
    try {
      await apiRequest("/integrations/ai-provider-key", {
        method: "PUT", token, body: { apiKey: aiProviderKeyInput.trim() },
      });
      setAiProviderKeyConfigured(true);
      setAiProviderKeyInput("");
      setAiProviderKeyMessage("Token saved securely.");
    } catch (requestError) {
      setAiProviderKeyMessage(requestError.message);
    } finally {
      setAiProviderKeyBusy(false);
    }
  }

  async function removeAiProviderKey() {
    setAiProviderKeyBusy(true); setAiProviderKeyMessage("");
    try {
      await apiRequest("/integrations/ai-provider-key", { method: "DELETE", token });
      setAiProviderKeyConfigured(false);
      setAiProviderKeyInput("");
      setAiProviderKeyMessage("Token removed.");
    } catch (requestError) {
      setAiProviderKeyMessage(requestError.message);
    } finally {
      setAiProviderKeyBusy(false);
    }
  }

  async function openWorkflow(id) {
    setError(""); setNotice("");
    try {
      const { workflow } = await apiRequest(`/workflows/${id}`, { token });
      setWorkflowId(workflow.id); setWorkflowName(workflow.name); setDescription(workflow.description || "");
      const graph = workflow.versions[0]?.graphData || { nodes: [], edges: [] };
      const editorNodes = graph.nodes.map((node) => ({
        id: node.id, type: "workflow", position: node.position,
        data: { label: node.label || node.type, nodeType: node.type, config: node.config || {} },
      }));
      const editorEdges = graph.edges.map((edge) => ({ ...edge }));
      setNodes(editorNodes);
      setEdges(editorEdges);
      setSavedSnapshot(workflowSnapshot(workflow.name, workflow.description, editorNodes, editorEdges));
      setExecutionResult(null);
      setSelectedNodeId(null);
      await loadWebhookUrls(workflow.id);
    } catch (requestError) { setError(requestError.message); }
  }

  async function loadWebhookUrls(id) {
    try {
      const { webhooks } = await apiRequest(`/workflows/${id}/webhooks`, { token });
      setWebhookUrls(webhooks || []);
    } catch {
      setWebhookUrls([]);
    }
  }

  function newWorkflow() {
    const node = { ...STARTER_NODE, id: crypto.randomUUID() };
    setWorkflowId(null); setWorkflowName("Untitled workflow"); setDescription("");
    setWebhookUrls([]);
    setSavedSnapshot(null);
    setExecutionResult(null);
    setNodes([{ id: node.id, type: "workflow", position: node.position, data: { label: node.label, nodeType: node.type, config: node.config } }]);
    setEdges([]); setSelectedNodeId(null); setNotice("New workflow ready. Save it to keep your changes."); setError("");
  }

  async function saveWorkflow() {
    setNotice(""); setError("");
    const graph = buildWorkflowGraph(nodes, edges);
    try {
      const result = workflowId
        ? await apiRequest(`/workflows/${workflowId}`, { method: "PUT", token, body: { name: workflowName, description, graph } })
        : await apiRequest("/workflows", { method: "POST", token, body: { name: workflowName, description, graph } });
      const saved = result.workflow;
      setWorkflowId(saved.id); setWorkflowName(saved.name); setDescription(saved.description || "");
      setSavedSnapshot(workflowSnapshot(saved.name, saved.description, nodes, edges));
      setExecutionResult(null);
      setWorkflows((current) => [saved, ...current.filter((item) => item.id !== saved.id)]);
      await loadWebhookUrls(saved.id);
      setNotice(`Saved version ${saved.versions[0]?.versionNumber || 1}.`);
      return true;
    } catch (requestError) {
      setError(requestError.message);
      return false;
    }
  }

  async function runWorkflow() {
    if (!workflowId) {
      setError("Save this workflow before running it.");
      return;
    }
    if (workflowSnapshot(workflowName, description, nodes, edges) !== savedSnapshot) {
      const saved = await saveWorkflow();
      if (!saved) return;
    }
    let triggerInput;
    try {
      triggerInput = JSON.parse(triggerInputText);
    } catch {
      setError("Manual trigger input must be valid JSON.");
      return;
    }
    setError(""); setNotice(""); setExecutionResult(null); setIsRunning(true);
    try {
      const { execution: queuedExecution } = await apiRequest(`/workflows/${workflowId}/execute`, {
        method: "POST", token, body: { input: triggerInput },
      });
      let execution = queuedExecution;
      const terminalStatuses = new Set(["COMPLETED", "FAILED", "CANCELLED"]);
      for (let attempt = 0; !terminalStatuses.has(execution.status) && attempt < 180; attempt += 1) {
        setNotice(`Execution ${execution.id} is ${execution.status.toLowerCase()}…`);
        await new Promise((resolve) => setTimeout(resolve, 1000));
        const detail = await apiRequest(`/executions/${execution.id}`, { token });
        execution = detail.execution;
      }
      const nodeExecutions = execution.nodeExecutions || [];
      const labelsById = new Map(nodes.map((node) => [node.id, node.data.label || node.data.nodeType]));
      const resultNodes = nodeExecutions.map((item) => ({
        nodeId: item.nodeId,
        label: labelsById.get(item.nodeId) || item.nodeType,
        type: item.nodeType,
        status: item.status,
        output: item.outputData,
        error: item.errorMessage,
      }));
      const outputNodeIds = new Set(resultNodes.filter((item) => item.type === "output.log").map((item) => item.nodeId));
      const latestOutputLogs = new Map();
      for (const log of execution.logs || []) {
        if (log.nodeId && outputNodeIds.has(log.nodeId) && log.level === "info") {
          latestOutputLogs.set(log.nodeId, {
            nodeId: log.nodeId,
            label: labelsById.get(log.nodeId) || "Output",
            message: log.message,
          });
        }
      }
      setExecutionResult({
        status: execution.status,
        createdAt: execution.createdAt,
        nodes: resultNodes,
        outputs: resultNodes.filter((item) => item.type === "output.log" && item.status === "COMPLETED"),
        outputMessages: [...latestOutputLogs.values()],
      });
      if (execution.status === "COMPLETED") setNotice(`Execution ${execution.id} completed.`);
      else if (execution.status === "FAILED" || execution.status === "CANCELLED") {
        setError(`Execution ${execution.status.toLowerCase()}: ${execution.errorMessage || "Check the run history for details."}`);
      } else {
        setError(`Execution ${execution.id} is still running. Check its status again shortly.`);
      }
    } catch (requestError) { setError(requestError.message); }
    finally { setIsRunning(false); }
  }

  const selectedNode = nodes.find((node) => node.id === selectedNodeId);
  return <ReactFlowProvider><WorkflowCanvas
    user={user} workflows={workflows} loading={loading} workflowId={workflowId}
    aiProviderKeyConfigured={aiProviderKeyConfigured} aiProviderKeyInput={aiProviderKeyInput} setAiProviderKeyInput={setAiProviderKeyInput}
    aiProviderKeyBusy={aiProviderKeyBusy} aiProviderKeyMessage={aiProviderKeyMessage} onSaveAiProviderKey={saveAiProviderKey} onRemoveAiProviderKey={removeAiProviderKey}
    workflowName={workflowName} setWorkflowName={setWorkflowName} description={description} setDescription={setDescription}
    nodes={nodes} setNodes={setNodes} onNodesChange={onNodesChange} edges={edges} setEdges={setEdges} onEdgesChange={onEdgesChange}
    selectedNodeId={selectedNodeId} setSelectedNodeId={setSelectedNodeId} selectedNode={selectedNode} webhookUrls={webhookUrls}
    notice={notice} error={error} setError={setError} executionResult={executionResult} isRunning={isRunning} triggerInputText={triggerInputText} setTriggerInputText={setTriggerInputText} onOpen={openWorkflow} onNew={newWorkflow} onSave={saveWorkflow} onRun={runWorkflow} onLogout={onLogout}
  /></ReactFlowProvider>;
}

function WorkflowCanvas(props) {
  const { screenToFlowPosition } = useReactFlow();
  function onDrop(event) {
    event.preventDefault();
    const type = event.dataTransfer.getData("application/workflow-node");
    const paletteNode = PALETTE_NODES.find((node) => node.type === type);
    if (!paletteNode) return;
    const id = crypto.randomUUID();
    const position = screenToFlowPosition({ x: event.clientX, y: event.clientY });
    props.setNodes((current) => [...current, { id, type: "workflow", position, data: { label: paletteNode.label, nodeType: type, config: {} } }]);
    props.setSelectedNodeId(id);
  }
  function updateSelectedNode(changes) {
    props.setNodes((current) => current.map((node) => node.id === props.selectedNodeId ? { ...node, data: { ...node.data, ...changes } } : node));
  }
  function updateNodeConfig(text) {
    try {
      const config = JSON.parse(text);
      if (!config || typeof config !== "object" || Array.isArray(config)) throw new Error("Config must be a JSON object");
      updateSelectedNode({ config }); props.setError("");
    } catch { props.setError("Node config must be a valid JSON object."); }
  }
  function deleteSelectedNode() {
    const id = props.selectedNodeId;
    props.setNodes((current) => current.filter((node) => node.id !== id));
    props.setEdges((current) => current.filter((edge) => edge.source !== id && edge.target !== id));
    props.setSelectedNodeId(null);
  }

  return <main className="app-shell">
    <header className="topbar"><div><span className="brand-mark">A</span><strong>Workflow Studio</strong></div>
      <div className="topbar-user"><span>{props.user.name || props.user.email}</span><button className="quiet-button" onClick={props.onLogout}>Sign out</button></div>
    </header>
    <div className="workspace">
      <aside className="workflow-sidebar">
        <button className="primary-button full-width" onClick={props.onNew}>+ New workflow</button>
        <div className="sidebar-heading">Your workflows</div>
        {props.loading && <p className="muted small">Loading workflows…</p>}
        {props.workflows.map((workflow) => <button key={workflow.id} className={`workflow-link ${workflow.id === props.workflowId ? "active" : ""}`} onClick={() => props.onOpen(workflow.id)}>
          <span>{workflow.name}</span><small>v{workflow.versions[0]?.versionNumber || 1}</small>
        </button>)}
        {!props.loading && props.workflows.length === 0 && <p className="muted small">Saved workflows will appear here.</p>}
      </aside>
      <section className="editor-area">
        <div className="editor-toolbar"><div className="workflow-title-fields">
          <input aria-label="Workflow name" className="workflow-name" value={props.workflowName} onChange={(event) => props.setWorkflowName(event.target.value)} />
          <input aria-label="Workflow description" className="workflow-description" placeholder="Add a short description" value={props.description} onChange={(event) => props.setDescription(event.target.value)} />
        </div><div className="toolbar-actions"><button className="quiet-button" disabled={!props.workflowId || props.isRunning} onClick={props.onRun}>{props.isRunning ? "Running…" : "Run"}</button><button className="primary-button save-button" onClick={props.onSave}>Save workflow</button></div></div>
        {(props.notice || props.error) && <div className={props.error ? "editor-message error-message" : "editor-message success-message"} role="status">{props.error || props.notice}</div>}
        <details className="run-input-panel">
          <summary>Manual trigger input (JSON)</summary>
          <textarea aria-label="Manual trigger input JSON" rows="4" value={props.triggerInputText} onChange={(event) => props.setTriggerInputText(event.target.value)} />
        </details>
        {props.executionResult && <section className="execution-summary" aria-label="Latest workflow run">
          <div className="execution-summary-heading">
            <strong>Latest run</strong>
            <span className={`execution-status status-${props.executionResult.status.toLowerCase()}`}>{props.executionResult.status}</span>
            {props.executionResult.createdAt && <time>{new Date(props.executionResult.createdAt).toLocaleString()}</time>}
          </div>
          <h3>Workflow output</h3>
          {props.executionResult.outputMessages.length > 0 ? <div className="workflow-output-list">
            {props.executionResult.outputMessages.map((item) => <article className="workflow-output-card" key={item.nodeId}>
              <strong>{item.label}</strong>
              <p className="workflow-output-message">{item.message}</p>
            </article>)}
          </div> : props.executionResult.outputs.length > 0 ? <div className="workflow-output-list">
            {props.executionResult.outputs.map((item) => <article className="workflow-output-card" key={item.nodeId}>
              <strong>{item.label}</strong>
              <pre>{formatNodeOutput(item.output)}</pre>
            </article>)}
          </div> : <p className="muted small">No Output node completed in this run. Check node details below or connect an Output node to the value you want to see.</p>}
          <details className="node-run-details">
            <summary>Node details ({props.executionResult.nodes.length})</summary>
            <div className="node-run-list">
              {props.executionResult.nodes.map((item) => <article className="node-run-card" key={item.nodeId}>
                <div className="node-run-heading"><span><strong>{item.label}</strong><small>{item.type}</small></span><span className={`execution-status status-${item.status.toLowerCase()}`}>{item.status}</span></div>
                {item.error && <p className="error-message">{item.error}</p>}
                {item.output !== null && <details><summary>Show node output</summary><pre>{formatNodeOutput(item.output)}</pre></details>}
              </article>)}
            </div>
          </details>
        </section>}
        <div className="editor-layout">
          <aside className="node-palette"><h2>Nodes</h2><p className="muted small">Drag a node onto the canvas</p>
            {PALETTE_NODES.map((node) => <button key={node.type} className="palette-node" draggable onDragStart={(event) => event.dataTransfer.setData("application/workflow-node", node.type)}>{node.label}<span>+</span></button>)}
          </aside>
          <div className="canvas-wrap" onDrop={onDrop} onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = "move"; }}>
            <ReactFlow nodes={props.nodes} edges={props.edges} nodeTypes={nodeTypes} onNodesChange={props.onNodesChange} onEdgesChange={props.onEdgesChange}
              onConnect={(connection) => props.setEdges((current) => addEdge({ ...connection, id: crypto.randomUUID() }, current))}
              onNodeClick={(event, node) => props.setSelectedNodeId(node.id)} onPaneClick={() => props.setSelectedNodeId(null)} fitView deleteKeyCode={null}>
              <Background color="#dce3ee" gap={20} /><Controls />
            </ReactFlow>
            {props.nodes.length === 0 && <div className="canvas-empty">Drag a node here to begin</div>}
          </div>
          <aside className="config-panel"><h2>Node settings</h2>
            <section className="provider-settings">
              <div className="provider-heading"><span className="provider-icon">✦</span><span><strong>AI provider</strong><small>Hugging Face Inference Providers</small></span></div>
              <p className="muted tiny">Use a token with Inference Providers access. <a href="https://huggingface.co/settings/tokens" target="_blank" rel="noreferrer">Create a token</a>. It is encrypted at rest and never saved in the workflow graph.</p>
              <label>Hugging Face API token<input type="password" autoComplete="new-password" value={props.aiProviderKeyInput} onChange={(event) => props.setAiProviderKeyInput(event.target.value)} placeholder={props.aiProviderKeyConfigured ? "Saved token · paste to replace" : "Paste your HF access token"} /></label>
              <div className="provider-actions"><button className="primary-button" type="button" onClick={props.onSaveAiProviderKey} disabled={props.aiProviderKeyBusy || !props.aiProviderKeyInput}>{props.aiProviderKeyBusy ? "Saving…" : props.aiProviderKeyConfigured ? "Update token" : "Save token"}</button>{props.aiProviderKeyConfigured && <button className="quiet-button" type="button" onClick={props.onRemoveAiProviderKey} disabled={props.aiProviderKeyBusy}>Remove</button>}</div>
              <p className={props.aiProviderKeyMessage.includes("saved") || props.aiProviderKeyMessage === "Token removed." ? "provider-message success-message" : "provider-message muted"} role="status">{props.aiProviderKeyMessage || (props.aiProviderKeyConfigured ? "Token is connected for AI nodes." : "Add a token before running workflows with AI nodes.")}</p>
            </section>
            {props.selectedNode ? <>
              <label>Label<input value={props.selectedNode.data.label} onChange={(event) => updateSelectedNode({ label: event.target.value })} /></label>
              <label>Configuration (JSON)<textarea rows="9" defaultValue={JSON.stringify(props.selectedNode.data.config || {}, null, 2)} key={props.selectedNode.id} onBlur={(event) => updateNodeConfig(event.target.value)} /></label>
              {props.selectedNode.data.nodeType === "integration.http" && <p className="muted tiny">HTTP config: url, method, headers, body, timeoutMs, and optional credentialId. Use {'{{input.field}}'} to insert an upstream value. Store authorization headers as encrypted credentials.</p>}
              {props.selectedNode.data.nodeType === "trigger.webhook" && <div className="webhook-help"><strong>Inbound webhook URL</strong>{props.webhookUrls.find((item) => item.nodeId === props.selectedNode.id) ? <><code>{props.webhookUrls.find((item) => item.nodeId === props.selectedNode.id).url}</code><button className="quiet-button" onClick={() => navigator.clipboard.writeText(props.webhookUrls.find((item) => item.nodeId === props.selectedNode.id).url)}>Copy URL</button></> : <p className="muted tiny">Save the workflow and configure WEBHOOK_SIGNING_SECRET to generate a URL.</p>}</div>}
              <p className="muted tiny">Type: {props.selectedNode.data.nodeType}</p><button className="danger-button" onClick={deleteSelectedNode}>Delete node</button>
            </> : <p className="muted small">Select a node to edit its label and configuration.</p>}
          </aside>
        </div>
      </section>
    </div>
  </main>;
}

function App() {
  const [session, setSession] = React.useState(null);
  const [authReady, setAuthReady] = React.useState(false);
  React.useEffect(() => {
    let active = true;
    apiRequest("/auth/refresh", { method: "POST" })
      .then(({ accessToken, user }) => { if (active) setSession({ accessToken, user }); })
      .catch(() => {})
      .finally(() => { if (active) setAuthReady(true); });
    return () => { active = false; };
  }, []);
  async function logout() {
    try { await apiRequest("/auth/logout", { method: "POST", token: session.accessToken }); } catch {}
    setSession(null);
  }
  if (!authReady) return <main className="auth-page"><p className="muted">Loading your session…</p></main>;
  if (!session) return <AuthScreen onAuthenticated={(accessToken, user) => setSession({ accessToken, user })} />;
  return <Editor token={session.accessToken} user={session.user} onLogout={logout} />;
}

createRoot(document.getElementById("root")).render(<React.StrictMode><App /></React.StrictMode>);
