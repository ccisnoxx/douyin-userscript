import type { ReactFiberNode } from "@components/types/compat";

// 同一父指针不一定代表同一分支。沿实际子链确认成员，兼容不完整的宿主信息。
const childBranch = (parent: ReactFiberNode, node: ReactFiberNode) => {
  const seen = new Set<ReactFiberNode>();
  for (let child: ReactFiberNode | null = parent.child; child && !seen.has(child); child = child.sibling) {
    if (child === node || child === node.alternate) return child;
    seen.add(child);
  }
};

export const committedFiber = (fiber: ReactFiberNode) => {
  if (!fiber.alternate) return fiber;
  let root = fiber;
  const visited = new Set<ReactFiberNode>();
  while (root.return && typeof root.return === "object") {
    if (visited.has(root)) return fiber;
    visited.add(root);
    const parent: ReactFiberNode = root.return;
    const other = parent.alternate;
    if (root.alternate && other) {
      if (parent.child && parent.child === other.child) {
        const shared = childBranch(parent, root);
        if (shared) return shared === root ? fiber : fiber.alternate;
      } else if (root.alternate.return === parent) {
        // 共享结束后两个 return 可能仍相同。始终让 root 指向原始 fiber 所属的候选分支。
        const member = childBranch(parent, root);
        const inOther = member ? member === root.alternate : childBranch(other, root) === root;
        root = inOther ? other : parent;
        continue;
      }
    }
    root = parent;
  }
  const state = root.stateNode as { current?: unknown } | null;
  return root.alternate && state?.current === root.alternate ? fiber.alternate : fiber;
};

export const committedParent = (fiber: ReactFiberNode): ReactFiberNode | null => {
  const parent = fiber.return;
  if (!parent || typeof parent !== "object") return null;
  return (parent.child && parent.child === parent.alternate?.child) || fiber.alternate?.return === parent
    ? committedFiber(parent)
    : parent;
};
