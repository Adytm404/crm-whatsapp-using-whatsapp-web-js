import { useCallback, useEffect, useState } from 'react';
import api from './api';
import socket from './socket';

// AI runs and tool approvals of one chat, kept live through socket events
// (agent_run, tool_approval_requested, tool_approval_decided).
export function useAgentActivity(deviceId, chatId) {
  const [runs, setRuns] = useState([]);
  const [approvals, setApprovals] = useState([]);

  useEffect(() => {
    if (!deviceId || !chatId) return undefined;
    let cancelled = false;
    const query = `deviceId=${encodeURIComponent(deviceId)}&chatId=${encodeURIComponent(chatId)}`;
    Promise.all([api.get(`/agent-runs?${query}`), api.get(`/tool-approvals?${query}`)])
      .then(([runsRes, approvalsRes]) => {
        if (cancelled) return;
        setRuns(Array.isArray(runsRes.data) ? runsRes.data : []);
        setApprovals(Array.isArray(approvalsRes.data) ? approvalsRes.data : []);
      })
      .catch(() => {});

    const sameChat = (payload) => payload?.deviceId === deviceId && payload?.chatId === chatId;
    const handleRun = (payload) => {
      if (!sameChat(payload) || !payload.run) return;
      setRuns((prev) => [payload.run, ...prev.filter((r) => r.id !== payload.run.id)]);
    };
    const handleApproval = (payload) => {
      if (!sameChat(payload) || !payload.approval) return;
      setApprovals((prev) => [payload.approval, ...prev.filter((a) => a.id !== payload.approval.id)]);
    };
    socket.on('agent_run', handleRun);
    socket.on('tool_approval_requested', handleApproval);
    socket.on('tool_approval_decided', handleApproval);
    return () => {
      cancelled = true;
      socket.off('agent_run', handleRun);
      socket.off('tool_approval_requested', handleApproval);
      socket.off('tool_approval_decided', handleApproval);
    };
  }, [deviceId, chatId]);

  const decide = useCallback(async (approvalId, decision) => {
    const res = await api.post(`/tool-approvals/${approvalId}`, { decision });
    if (res.data?.approval) {
      setApprovals((prev) => [res.data.approval, ...prev.filter((a) => a.id !== approvalId)]);
    }
    if (res.data?.run) setRuns((prev) => [res.data.run, ...prev.filter((r) => r.id !== res.data.run.id)]);
    return res.data;
  }, []);

  return {
    runs: runs.filter((r) => r.chatId === chatId && r.deviceId === deviceId),
    approvals: approvals.filter((a) => a.chatId === chatId && a.deviceId === deviceId),
    decide
  };
}

const CHIP_KINDS = new Set(['tool', 'approval', 'handoff']);
const HIDDEN_TOOLS = new Set(['no_answer', 'handoff_to_human']);

// Chips shown above an AI message: what the agent did in that run.
export function chipsForRun(run, approvals = []) {
  if (!run?.steps) return [];
  const chips = [];
  for (const step of run.steps) {
    if (step.kind === 'retrieval') {
      if (step.resultSummary && step.resultSummary !== 'none') chips.push({ key: `r${step.seq}`, label: step.label, status: 'ok', step });
      continue;
    }
    if (step.kind === 'guardrail' && ['blocked', 'warning'].includes(step.status)) {
      chips.push({ key: `g${step.seq}`, label: step.label, status: 'warning', step });
      continue;
    }
    if (!CHIP_KINDS.has(step.kind) || HIDDEN_TOOLS.has(step.name)) continue;
    let status = step.status === 'ok' ? 'ok' : step.status === 'pending' ? 'pending' : 'error';
    if (step.kind === 'approval') {
      const approval = approvals.find((a) => a.runId === run.id && a.tool === step.name);
      if (approval?.status === 'executed') status = 'ok';
      else if (['rejected', 'failed', 'cancelled'].includes(approval?.status)) status = 'error';
    }
    chips.push({ key: `s${step.seq}`, label: step.label || step.name, status, step });
  }
  return chips;
}

export const HANDOFF_REASON_LABELS = {
  needs_deposit: 'AI paused until the balance is topped up',
  window_closed: 'The 24-hour window is closed'
};

export function handoffReasonLabel(reason) {
  return HANDOFF_REASON_LABELS[reason] || reason || 'Handed off by the AI';
}
