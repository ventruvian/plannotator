import { useMemo } from 'react';
import type { ComposeSessionsModel } from '../api';
import { useAgentNames } from '../agents/agentNames';
import { composeTargets, findTarget, type LaunchMachine, type MachineLaunchRead } from './model';
import { withGivenSessionNames } from './useComposeSessions';
import { apartTails } from './sessionApart';
import { useSessionNames } from './sessionNames';

/** To's running agent: `chosen`, or while that one does not run the first of `named` that does (compose/useComposeTags.ts), here or on a linked computer. */
export function useLinkedTarget(otherMachines: boolean, there: { machines: readonly LaunchMachine[]; reads: ReadonlyMap<string, MachineLaunchRead> }, projects: ComposeSessionsModel['projects'], chosen: string | null, named: readonly string[] = NOBODY) {
  const agentNames = useAgentNames();
  const linkedSessions = useMemo(() => {
    const out = new Map<string, ComposeSessionsModel['projects']>();
    if (!otherMachines) return out;
    for (const [id, read] of there.reads) out.set(id, withGivenSessionNames({ serverSession: '', home: read.home ?? '', projects: read.projects ?? [] }, agentNames)?.projects ?? []);
    return out;
  }, [otherMachines, there.reads, agentNames]);
  const found = useMemo(() => {
    for (const session of chosen ? [chosen, ...named] : named) {
      const here = findTarget(projects, session);
      if (here) return { target: here, machine: null };
      for (const machine of there.machines) {
        const target = !machine.self && machine.state !== 'revoked' ? findTarget(linkedSessions.get(machine.id) ?? [], session) : null;
        if (target) return { target, machine };
      }
    }
    return null;
  }, [projects, chosen, named, linkedSessions, there.machines]);
  const target = found?.target ?? null, linkedMachine = found?.machine ?? null;
  const anyLive = composeTargets(projects).length > 0 || [...linkedSessions.values()].some((p) => composeTargets(p).length > 0);
  // What tells the picked session from another on its machine that reads the same (sessionApart.ts): To's Tip and spoken name say it.
  const nameOf = useSessionNames();
  const session = target?.session ?? null;
  const targetApart = useMemo(() => {
    if (!session) return null;
    const peers = composeTargets(linkedMachine ? (linkedSessions.get(linkedMachine.id) ?? []) : projects);
    return apartTails(peers, nameOf).get(session) ?? null;
  }, [session, linkedMachine, linkedSessions, projects, nameOf]);
  return { linkedSessions, chosen: session ?? named[0] ?? chosen, target, targetOn: linkedMachine?.id ?? null, targetMachineName: linkedMachine?.name ?? null, anyLive, targetApart };
}

const NOBODY: readonly string[] = [];
