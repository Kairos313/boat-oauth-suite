import { useState } from "react";
import { GitBranch, GitFork, Trash2 } from "lucide-react";
import { HARNESS_CATALOG, type BoatHarnessProvider } from "@suite/boat-core";
import type { BranchTreeNode, RewindCapabilities } from "../../shared/types.ts";
import { truncate } from "../format.ts";
import { Button, ScopeHint, StateDot } from "./ui.tsx";

export interface BranchTreeProps {
  tree: BranchTreeNode[];
  currentSandboxId: string | null;
  currentSandboxName: string | null;
  /** Ids that can be opened (present in the sandbox list for the active org). */
  openableIds: ReadonlySet<string>;
  capabilities: RewindCapabilities | null;
  reauthHref: string;
  deletingId: string | null;
  onSelect: (sandboxId: string) => void;
  onDelete: (sandboxId: string) => void;
}

function containsSandbox(node: BranchTreeNode, sandboxId: string): boolean {
  return node.sandboxId === sandboxId || node.children.some((child) => containsSandbox(child, sandboxId));
}

export function BranchTree(props: BranchTreeProps) {
  const { tree, currentSandboxId, currentSandboxName } = props;
  const inTree = currentSandboxId ? tree.some((root) => containsSandbox(root, currentSandboxId)) : true;
  const roots: BranchTreeNode[] =
    !inTree && currentSandboxId
      ? [
          { sandboxId: currentSandboxId, name: currentSandboxName, state: null, isRoot: true, branch: null, children: [] },
          ...tree,
        ]
      : tree;
  const hasBranches = tree.length > 0;

  return (
    <div data-testid="branch-tree" className="space-y-2 p-2.5">
      {roots.length > 0 && (
        <ul className="space-y-0.5">
          {roots.map((root) => (
            <BranchNode key={root.sandboxId} node={root} depth={0} {...props} />
          ))}
        </ul>
      )}
      {!hasBranches && (
        <p className="px-1 text-[11px] leading-relaxed text-zinc-500">
          No branches yet. Fork from a saved checkpoint or from HEAD and the lineage shows up here.
        </p>
      )}
      {hasBranches && props.capabilities && !props.capabilities.canDeleteBranch && (
        <ScopeHint
          scopes={props.capabilities.missing.deleteBranch}
          action="Deleting branches"
          reauthHref={props.reauthHref}
          className="px-1"
        />
      )}
    </div>
  );
}

function BranchNode({
  node,
  depth,
  ...props
}: BranchTreeProps & { node: BranchTreeNode; depth: number }) {
  const [confirming, setConfirming] = useState(false);
  const isCurrent = node.sandboxId === props.currentSandboxId;
  const openable = props.openableIds.has(node.sandboxId);
  const branch = node.branch;
  const harness = branch?.provider ? HARNESS_CATALOG[branch.provider as BoatHarnessProvider] : undefined;
  const canDelete = Boolean(branch) && Boolean(props.capabilities?.canDeleteBranch);
  const deleting = props.deletingId === node.sandboxId;

  return (
    <li>
      <div
        data-testid={`branch-node-${node.sandboxId}`}
        data-current={isCurrent}
        style={{ marginLeft: depth > 0 ? 10 : 0 }}
        className={`group relative flex items-center gap-2 rounded-md border px-2 py-1.5 transition-colors ${
          isCurrent
            ? "border-sky-500/40 bg-sky-500/10"
            : "border-transparent hover:border-zinc-800 hover:bg-zinc-800/40"
        }`}
      >
        {depth > 0 && (
          <span aria-hidden className="absolute -left-[11px] top-0 h-1/2 w-[10px] rounded-bl border-b border-l border-zinc-700" />
        )}
        <button
          type="button"
          disabled={!openable || isCurrent}
          onClick={() => props.onSelect(node.sandboxId)}
          title={openable ? "Open this sandbox's timeline" : "This sandbox is no longer available"}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left disabled:cursor-default"
        >
          {node.isRoot ? (
            <GitBranch className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
          ) : (
            <GitFork className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
          )}
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1.5">
              <StateDot state={node.state} />
              <span className={`truncate text-xs font-medium ${openable ? "text-zinc-100" : "text-zinc-500 line-through"}`}>
                {node.name ?? node.sandboxId}
              </span>
              {!openable && (
                <span className="shrink-0 rounded bg-zinc-800 px-1 text-[9px] font-semibold uppercase tracking-wider text-zinc-500">
                  gone
                </span>
              )}
            </span>
            <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 font-mono text-[10px] text-zinc-500">
              <span>{node.sandboxId}</span>
              {branch && (
                <span className={branch.mode === "checkpoint" ? "text-emerald-400/90" : "text-sky-400/90"}>
                  {branch.mode === "checkpoint" ? `from ${truncate(branch.checkpointName ?? "checkpoint", 26)}` : "from HEAD"}
                </span>
              )}
              {harness && <span style={{ color: harness.accent }}>{harness.shortLabel}</span>}
            </span>
          </span>
        </button>

        {branch && (
          <span className="flex shrink-0 items-center gap-1">
            {confirming ? (
              <>
                <Button
                  size="xs"
                  variant="danger"
                  busy={deleting}
                  data-testid={`branch-delete-confirm-${node.sandboxId}`}
                  onClick={() => {
                    setConfirming(false);
                    props.onDelete(node.sandboxId);
                  }}
                >
                  Delete
                </Button>
                <Button size="xs" onClick={() => setConfirming(false)}>
                  Keep
                </Button>
              </>
            ) : (
              <button
                type="button"
                disabled={!canDelete || deleting}
                data-testid={`branch-delete-${node.sandboxId}`}
                onClick={() => setConfirming(true)}
                title={
                  canDelete
                    ? "Delete this branch sandbox"
                    : "Deleting branches needs sandbox.delete-own, which was unticked at sign-in"
                }
                aria-label={`Delete branch ${node.sandboxId}`}
                className="cursor-pointer rounded p-1 text-zinc-500 opacity-0 transition hover:bg-rose-500/15 hover:text-rose-300 focus-visible:opacity-100 group-hover:opacity-100 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-zinc-500"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )}
          </span>
        )}
      </div>
      {node.children.length > 0 && (
        <ul className="mt-0.5 space-y-0.5" style={{ marginLeft: (depth > 0 ? 10 : 0) + 9 }}>
          {node.children.map((child) => (
            <BranchNode key={child.sandboxId} {...props} node={child} depth={1} />
          ))}
        </ul>
      )}
    </li>
  );
}
