import { useId } from "react";

const formatAmount = (amount) =>
  `₹${Number(amount).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

const formatBalance = (balance) =>
  `${balance > 0 ? "+" : balance < 0 ? "−" : ""}₹${Math.abs(balance).toFixed(2)}`;

const truncateName = (name, maxLength = 9) =>
  name.length > maxLength ? `${name.slice(0, maxLength - 1)}…` : name;

export default function FewestPaymentsGraph({ members, transfers }) {
  const markerId = `settlement-arrow-${useId().replace(/:/g, "")}`;
  const size = Math.max(480, 2 * Math.max(150, members.length * 14) + 100);
  const center = size / 2;
  const radius = Math.max(150, members.length * 14);
  const nodeRadius = 35;
  const positions = members.map((member, index) => {
    const angle = -Math.PI / 2 + (2 * Math.PI * index) / members.length;
    return {
      ...member,
      x: center + radius * Math.cos(angle),
      y: center + radius * Math.sin(angle),
    };
  });
  const positionsById = new Map(
    positions.map((member) => [member.user._id.toString(), member]),
  );
  const maxAmount = Math.max(...transfers.map(({ amount }) => amount), 1);
  const edges = transfers.map((transfer, index) => {
    const from = positionsById.get(transfer.from.toString());
    const to = positionsById.get(transfer.to.toString());
    if (!from || !to) return null;

    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const length = Math.hypot(dx, dy);
    const ux = dx / length;
    const uy = dy / length;
    const start = {
      x: from.x + ux * (nodeRadius + 2),
      y: from.y + uy * (nodeRadius + 2),
    };
    const end = {
      x: to.x - ux * (nodeRadius + 7),
      y: to.y - uy * (nodeRadius + 7),
    };
    const bend = 20 + (index % 4) * 13;
    const direction = index % 2 === 0 ? 1 : -1;
    const control = {
      x: (start.x + end.x) / 2 - uy * bend * direction,
      y: (start.y + end.y) / 2 + ux * bend * direction,
    };
    const label = {
      x: 0.25 * start.x + 0.5 * control.x + 0.25 * end.x,
      y: 0.25 * start.y + 0.5 * control.y + 0.25 * end.y,
    };

    return {
      ...transfer,
      key: `${transfer.from}-${transfer.to}-${index}`,
      path: `M ${start.x} ${start.y} Q ${control.x} ${control.y} ${end.x} ${end.y}`,
      label,
      strokeWidth: 1.5 + (Math.log1p(transfer.amount) / Math.log1p(maxAmount)) * 4,
    };
  }).filter(Boolean);

  return (
    <div className="space-y-4">
      <div
        className="overflow-x-auto rounded-xl border border-white/[0.06] bg-surface-200/30"
        role="region"
        aria-label="Fewest-payments settlement graph"
        tabIndex={0}
      >
        <svg
          aria-hidden="true"
          className="mx-auto block max-w-none"
          width={size}
          height={size}
          viewBox={`0 0 ${size} ${size}`}
        >
          <defs>
            <marker
              id={markerId}
              markerWidth="8"
              markerHeight="8"
              refX="7"
              refY="4"
              orient="auto"
              markerUnits="userSpaceOnUse"
            >
              <path d="M 0 0 L 8 4 L 0 8 z" fill="#34d399" />
            </marker>
          </defs>

          {edges.map((edge) => (
            <g key={edge.key}>
              <path
                d={edge.path}
                fill="none"
                stroke="#34d399"
                strokeWidth={edge.strokeWidth}
                strokeOpacity="0.8"
                markerEnd={`url(#${markerId})`}
              />
              <rect
                x={edge.label.x - 39}
                y={edge.label.y - 11}
                width="78"
                height="22"
                rx="7"
                fill="#111827"
                stroke="#374151"
              />
              <text
                x={edge.label.x}
                y={edge.label.y + 4}
                textAnchor="middle"
                fill="#d1fae5"
                fontSize="11"
                fontWeight="700"
              >
                {formatAmount(edge.amount)}
              </text>
            </g>
          ))}

          {positions.map((member) => {
            const isFormer = member.status !== "active";
            return (
              <g key={member.user._id} transform={`translate(${member.x} ${member.y})`}>
                <title>
                  {member.user.name}
                  {isFormer ? " (former member)" : ""}
                  : {formatBalance(member.balance)}
                </title>
                <circle
                  r={nodeRadius}
                  fill={isFormer ? "#292524" : "#172b2a"}
                  stroke={isFormer ? "#a8a29e" : "#34d399"}
                  strokeWidth="2"
                  strokeDasharray={isFormer ? "4 3" : undefined}
                />
                <text
                  y="-3"
                  textAnchor="middle"
                  fill={isFormer ? "#d6d3d1" : "#f3f4f6"}
                  fontSize="10"
                  fontWeight="700"
                >
                  {truncateName(member.user.name)}
                </text>
                <text
                  y="13"
                  textAnchor="middle"
                  fill={member.balance > 0 ? "#6ee7b7" : member.balance < 0 ? "#fca5a5" : "#9ca3af"}
                  fontSize="9"
                >
                  {formatBalance(member.balance)}
                </text>
                {isFormer && (
                  <text
                    y="49"
                    textAnchor="middle"
                    fill="#a8a29e"
                    fontSize="8"
                    fontWeight="700"
                  >
                    FORMER
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs" aria-label="Fewest-payments transfers">
          <caption className="sr-only">Transfers in the fewest-payments comparison</caption>
          <thead className="text-gray-500 uppercase tracking-wider">
            <tr>
              <th scope="col" className="px-3 py-2">From</th>
              <th scope="col" className="px-3 py-2">To</th>
              <th scope="col" className="px-3 py-2 text-right">Amount</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.05]">
            {transfers.map((transfer, index) => {
              const from = positionsById.get(transfer.from.toString());
              const to = positionsById.get(transfer.to.toString());
              return (
                <tr key={`${transfer.from}-${transfer.to}-${index}`} className="text-gray-300">
                  <td className="px-3 py-2">{from?.user.name || "Unknown member"}</td>
                  <td className="px-3 py-2">{to?.user.name || "Unknown member"}</td>
                  <td className="px-3 py-2 text-right font-semibold text-emerald-300">
                    {formatAmount(transfer.amount)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
