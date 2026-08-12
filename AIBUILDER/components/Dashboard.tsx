"use client";

import { useEffect, useMemo, useState } from "react";
import type {
  Role, StepType, TriggerType, Workflow, WorkflowInput, WorkflowStep, WorkflowTrigger, StepRun, WorkflowRun
} from "@/lib/types";

const STEP_META: Record<StepType, { icon: string; label: string; color: string; description: string }> = {
  llm_call: { icon: "✦", label: "LLM Call", color: "purple", description: "Call an LLM and produce structured output." },
  http_request: { icon: "↗", label: "HTTP Request", color: "blue", description: "Call an external API." },
  db_write: { icon: "▣", label: "DB Write", color: "orange", description: "Persist a result into your database." },
  notify: { icon: "⌁", label: "Notify", color: "green", description: "Emit a Slack/email-style event." },
  conditional_branch: { icon: "◇", label: "Conditional", color: "yellow", description: "Branch from previous output." },
  approval_gate: { icon: "✓", label: "Approval Gate", color: "red", description: "Pause until an authorized user approves." }
};

const TRIGGER_LABELS: Record<TriggerType, string> = {
  manual: "Manual",
  webhook: "Webhook",
  scheduled: "Scheduled",
  database_event: "Database Event"
};

type FakeUser = { id: string; name: string; email: string; orgId: string; role: Role };
type Org = { id: string; name: string; role: Role; callsUsed: number; callsAllowed: number };

export function Dashboard() {
  const [user, setUser] = useState<FakeUser | null>(null);
  const [orgs, setOrgs] = useState<Org[]>([]);
  const [activeOrgId, setActiveOrgId] = useState("org-a");
  const [workflows, setWorkflows] = useState<Workflow[]>([]);
  const [selectedId, setSelectedId] = useState("wf-a");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [run, setRun] = useState<WorkflowRun | null>(null);
  const [stepRuns, setStepRuns] = useState<StepRun[]>([]);
  const [toast, setToast] = useState("");
  const [showAdd, setShowAdd] = useState(false);
  const [newType, setNewType] = useState<StepType>("llm_call");

  const activeOrg = orgs.find((o) => o.id === activeOrgId);
  const selected = workflows.find((w) => w.id === selectedId) || workflows[0];
  const canEdit = activeOrg?.role === "owner" || activeOrg?.role === "editor";
  const canRun = canEdit;

  useEffect(() => {
    fetch("/api/me").then((r) => r.json()).then((data) => {
      setUser(data.user);
      setOrgs(data.organizations);
    });
  }, []);

  useEffect(() => {
    setLoading(true);
    fetch(`/api/workflows?orgId=${activeOrgId}`)
      .then((r) => r.json())
      .then((data) => {
        setWorkflows(data.workflows);
        setSelectedId(data.workflows[0]?.id || "");
        setLoading(false);
      });
  }, [activeOrgId]);

  useEffect(() => {
    if (!run?.id) return;
    const es = new EventSource(`/api/runs/${run.id}/stream`);
    es.onmessage = (event) => {
      const message = JSON.parse(event.data);
      if (message.run) setRun(message.run);
      if (message.stepRun) {
        setStepRuns((prev) => {
          const idx = prev.findIndex((s) => s.id === message.stepRun.id);
          if (idx < 0) return [...prev, message.stepRun];
          const next = [...prev];
          next[idx] = message.stepRun;
          return next;
        });
      }
      if (message.steps) setStepRuns(message.steps);
    };
    es.onerror = () => es.close();
    return () => es.close();
  }, [run?.id]);

  const usagePercent = activeOrg ? Math.min(100, Math.round((activeOrg.callsUsed / activeOrg.callsAllowed) * 100)) : 0;
  const selectedStepRuns = useMemo(() => new Map(stepRuns.map((s) => [s.stepId, s])), [stepRuns]);

  function updateSelected(updater: (w: Workflow) => Workflow) {
    if (!selected || !canEdit) return;
    setWorkflows((prev) => prev.map((w) => w.id === selected.id ? updater(w) : w));
  }

  function addStep() {
    if (!selected || !canEdit) return;
    if ((newType === "db_write" || newType === "notify") && activeOrg?.role !== "owner") {
      setToast("Only an owner can add DB Write or Notify steps.");
      return;
    }
    const step: WorkflowStep = {
      id: `step-${Date.now()}`,
      workflowId: selected.id,
      position: selected.steps.length,
      type: newType,
      name: STEP_META[newType].label,
      config: newType === "llm_call"
        ? { prompt: "Analyze the previous step." }
        : newType === "http_request"
        ? { url: "https://jsonplaceholder.typicode.com/todos/1", method: "GET" }
        : newType === "db_write"
        ? { table: "workflow_results" }
        : newType === "notify"
        ? { message: "Workflow completed." }
        : newType === "conditional_branch"
        ? { condition: "output.label === 'hot'", truePath: "notify", falsePath: "approval" }
        : { approvalMessage: "Approval is required to continue." }
    };
    updateSelected((w) => ({ ...w, steps: [...w.steps, step] }));
    setShowAdd(false);
  }

  function removeStep(id: string) {
    updateSelected((w) => ({
      ...w,
      steps: w.steps.filter((s) => s.id !== id).map((s, i) => ({ ...s, position: i }))
    }));
  }

  function moveStep(id: string, direction: -1 | 1) {
    updateSelected((w) => {
      const index = w.steps.findIndex((s) => s.id === id);
      const nextIndex = index + direction;
      if (index < 0 || nextIndex < 0 || nextIndex >= w.steps.length) return w;
      const steps = [...w.steps];
      [steps[index], steps[nextIndex]] = [steps[nextIndex], steps[index]];
      return { ...w, steps: steps.map((s, i) => ({ ...s, position: i })) };
    });
  }

  function updateStep(id: string, patch: Partial<WorkflowStep>) {
    updateSelected((w) => ({ ...w, steps: w.steps.map((s) => s.id === id ? { ...s, ...patch } : s) }));
  }

  async function saveWorkflow() {
    if (!selected || !canEdit) return;
    setSaving(true);
    const payload: WorkflowInput = {
      id: selected.id,
      orgId: selected.orgId,
      name: selected.name,
      description: selected.description,
      active: selected.active,
      steps: selected.steps,
      triggers: selected.triggers
    };
    const res = await fetch("/api/workflows", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
    const data = await res.json();
    setWorkflows((prev) => prev.map((w) => w.id === data.workflow.id ? data.workflow : w));
    setSaving(false);
    setToast("Workflow saved.");
  }

  async function runWorkflow(trigger: TriggerType = "manual") {
    if (!selected || !canRun) return;
    setToast("");
    setStepRuns([]);
    setRun(null);
    const endpoint = trigger === "webhook" ? `/api/webhook/${selected.id}` : "/api/runs";
    const body = trigger === "webhook" ? { lead: "Demo lead", source: "external-system" } : { workflowId: selected.id, userId: user?.id };
    const res = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = await res.json();
    if (!data.ok) return setToast(data.error || "Run failed.");
    setRun({ id: data.runId, workflowId: selected.id, orgId: selected.orgId, status: "queued", startedAt: new Date().toISOString(), trigger });
    setToast(trigger === "webhook" ? "Webhook trigger accepted." : "Workflow started.");
  }

  async function approve(stepId: string) {
    if (!run || !user) return;
    const res = await fetch("/api/approve", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ runId: run.id, stepId, userId: user.id }) });
    const data = await res.json();
    setToast(data.ok ? "Approval accepted. Workflow resumed." : data.error);
  }

  function switchOrg(orgId: string) {
    setActiveOrgId(orgId);
    setRun(null);
    setStepRuns([]);
    const target = orgs.find((o) => o.id === orgId);
    if (target) {
      // Demo auth switch. In Nhost this would be the signed-in user's org context.
      const demoUserId = orgId === "org-a" ? "user-a" : "user-b";
      setUser((prev) => prev ? { ...prev, id: demoUserId, orgId, role: target.role, name: target.role === "owner" ? "Alex Owner" : "Ben Viewer" } : prev);
    }
  }

  if (loading && !workflows.length) {
    return <main className="loading-screen">Loading AgentFlow…</main>;
  }

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <div className="brand"><span className="brand-mark">✦</span><span>AgentFlow</span></div>
        <div className="workspace-label">WORKSPACE</div>
        <div className="org-switcher">
          <select value={activeOrgId} onChange={(e) => switchOrg(e.target.value)}>
            {orgs.map((org) => <option key={org.id} value={org.id}>{org.name} · {org.role}</option>)}
          </select>
        </div>
        <nav>
          <button className="nav-item active">⌘ <span>Workflows</span></button>
          <button className="nav-item">◫ <span>Runs</span></button>
          <button className="nav-item">◎ <span>Triggers</span></button>
          <button className="nav-item">⚙ <span>Settings</span></button>
        </nav>
        <div className="sidebar-bottom">
          <div className="security-card">
            <div className="tiny-title">SECURITY MODEL</div>
            <div className="security-line"><span>✓</span> Org-scoped access</div>
            <div className="security-line"><span>✓</span> Role-based actions</div>
            <div className="security-line"><span>✓</span> Step-level gates</div>
          </div>
          <div className="user-mini">
            <div className="avatar">{user?.name?.slice(0, 1) || "A"}</div>
            <div><strong>{user?.name}</strong><small>{user?.email}</small></div>
          </div>
        </div>
      </aside>

      <section className="main">
        <header className="topbar">
          <div>
            <div className="eyebrow">WORKFLOW AUTOMATION</div>
            <h1>Workflows</h1>
          </div>
          <div className="top-actions">
            <div className="usage">
              <div className="usage-row"><span>Monthly usage</span><strong>{activeOrg?.callsUsed} / {activeOrg?.callsAllowed}</strong></div>
              <div className="usage-track"><div style={{ width: `${usagePercent}%` }} /></div>
            </div>
            {canEdit && <button className="btn primary" onClick={saveWorkflow}>{saving ? "Saving…" : "Save changes"}</button>}
          </div>
        </header>

        <div className="content-grid">
          <section className="workflow-list panel">
            <div className="panel-heading"><div><h2>Your workflows</h2><p>{workflows.length} workflow{workflows.length === 1 ? "" : "s"}</p></div><button className="icon-btn" onClick={() => setToast("Create workflow can be wired to the same POST API.")}>＋</button></div>
            {workflows.map((w) => (
              <button key={w.id} onClick={() => { setSelectedId(w.id); setRun(null); setStepRuns([]); }} className={`workflow-item ${selected?.id === w.id ? "selected" : ""}`}>
                <div className="workflow-icon">✦</div>
                <div className="workflow-copy"><strong>{w.name}</strong><span>{w.steps.length} steps · {w.triggers.length} triggers</span></div>
                <span className={`status-dot ${w.active ? "on" : ""}`} />
              </button>
            ))}
          </section>

          <section className="builder">
            {selected && <>
              <div className="builder-head">
                <div>
                  <input className="workflow-title" value={selected.name} disabled={!canEdit} onChange={(e) => updateSelected((w) => ({ ...w, name: e.target.value }))} />
                  <input className="workflow-description" value={selected.description} disabled={!canEdit} onChange={(e) => updateSelected((w) => ({ ...w, description: e.target.value }))} />
                </div>
                <div className="run-actions">
                  {canRun && <button className="btn secondary" onClick={() => runWorkflow("webhook")}>↗ Webhook test</button>}
                  {canRun && <button className="btn run" onClick={() => runWorkflow("manual")}>▶ Run</button>}
                  {!canRun && <span className="viewer-pill">Viewer · read only</span>}
                </div>
              </div>

              <div className="trigger-strip">
                <span className="strip-label">TRIGGERS</span>
                {selected.triggers.map((trigger) => (
                  <div className={`trigger-chip ${trigger.enabled ? "enabled" : ""}`} key={trigger.id}>
                    <span>{trigger.type === "webhook" ? "↗" : trigger.type === "manual" ? "▶" : "◷"}</span>
                    {TRIGGER_LABELS[trigger.type]}
                    {trigger.enabled && <small>ON</small>}
                  </div>
                ))}
                {canEdit && <button className="add-trigger" onClick={() => updateSelected((w) => ({ ...w, triggers: [...w.triggers, { id: `tr-${Date.now()}`, workflowId: w.id, type: "scheduled", enabled: true }] }))}>＋ Add trigger</button>}
              </div>

              <div className="canvas">
                <div className="canvas-grid" />
                <div className="flow">
                  {selected.steps.map((step, index) => {
                    const meta = STEP_META[step.type];
                    const sr = selectedStepRuns.get(step.id);
                    return (
                      <div className="step-wrap" key={step.id}>
                        {index > 0 && <div className="connector"><span>↓</span></div>}
                        <article className={`step-card ${meta.color} ${sr?.status === "paused" ? "paused-card" : ""}`}>
                          <div className="step-top">
                            <div className={`step-icon ${meta.color}`}>{meta.icon}</div>
                            <div className="step-heading">
                              <input value={step.name} disabled={!canEdit} onChange={(e) => updateStep(step.id, { name: e.target.value })} />
                              <span>{meta.label}</span>
                            </div>
                            {sr && <span className={`run-status ${sr.status}`}>{sr.status}</span>}
                            {canEdit && <button className="more-btn" onClick={() => removeStep(step.id)}>×</button>}
                          </div>
                          <div className="step-config">
                            {step.type === "llm_call" && <textarea disabled={!canEdit} value={step.config.prompt || ""} onChange={(e) => updateStep(step.id, { config: { ...step.config, prompt: e.target.value } })} />}
                            {step.type === "http_request" && <input disabled={!canEdit} value={step.config.url || ""} onChange={(e) => updateStep(step.id, { config: { ...step.config, url: e.target.value } })} />}
                            {step.type === "conditional_branch" && <><div className="config-line"><span>IF</span><code>{step.config.condition}</code></div><div className="branch-pills"><span>TRUE → {step.config.truePath}</span><span>FALSE → {step.config.falsePath}</span></div></>}
                            {step.type === "approval_gate" && <div className="approval-config">{step.config.approvalMessage}</div>}
                            {step.type === "db_write" && <div className="config-line"><span>TABLE</span><code>{step.config.table || "workflow_results"}</code></div>}
                            {step.type === "notify" && <div className="config-line"><span>EVENT</span><code>{step.config.message || "Notification"}</code></div>}
                          </div>
                          {sr?.output && <pre className="output-preview">{JSON.stringify(sr.output, null, 2)}</pre>}
                          {sr?.status === "paused" && canRun && <button className="approve-btn" onClick={() => approve(step.id)}>✓ Approve & continue</button>}
                          <div className="step-footer">
                            <span>#{index + 1}</span>
                            {canEdit && <div><button onClick={() => moveStep(step.id, -1)}>↑</button><button onClick={() => moveStep(step.id, 1)}>↓</button></div>}
                          </div>
                        </article>
                      </div>
                    );
                  })}
                  {canEdit && <button className="add-step" onClick={() => setShowAdd(true)}>＋ Add step</button>}
                </div>
                <div className="canvas-legend"><span>Drag/reorder is simulated with ↑ ↓ controls</span><span>Live execution via SSE → future Hasura subscription</span></div>
              </div>
            </>}
          </section>
        </div>

        {run && (
          <section className="run-drawer">
            <div><span className={`big-run-dot ${run.status}`} /><div><strong>Run {run.id.slice(-8)}</strong><small>{run.trigger} · {run.status}</small></div></div>
            <div className="run-progress">{selected?.steps.map((s) => <div key={s.id} className={`mini-step ${selectedStepRuns.get(s.id)?.status || "pending"}`}><span>{selectedStepRuns.get(s.id)?.status === "completed" ? "✓" : selectedStepRuns.get(s.id)?.status === "paused" ? "!" : "•"}</span>{s.name}</div>)}</div>
            <button className="icon-btn" onClick={() => setRun(null)}>×</button>
          </section>
        )}

        {showAdd && (
          <div className="modal-backdrop" onClick={() => setShowAdd(false)}>
            <div className="modal" onClick={(e) => e.stopPropagation()}>
              <div className="modal-head"><h3>Add workflow step</h3><button className="icon-btn" onClick={() => setShowAdd(false)}>×</button></div>
              <p>Choose a node. Owner-only nodes are enforced by the UI and fake API boundary.</p>
              <div className="type-grid">
                {(Object.keys(STEP_META) as StepType[]).map((type) => (
                  <button key={type} className={`type-option ${newType === type ? "selected" : ""}`} onClick={() => setNewType(type)}>
                    <span className={`step-icon ${STEP_META[type].color}`}>{STEP_META[type].icon}</span><strong>{STEP_META[type].label}</strong><small>{STEP_META[type].description}</small>
                  </button>
                ))}
              </div>
              <button className="btn primary full" onClick={addStep}>Add {STEP_META[newType].label}</button>
            </div>
          </div>
        )}

        {toast && <button className="toast" onClick={() => setToast("")}>{toast} <span>×</span></button>}
      </section>
    </main>
  );
}