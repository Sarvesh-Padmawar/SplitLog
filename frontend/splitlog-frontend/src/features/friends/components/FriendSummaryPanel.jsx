import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowLeft, TrendingDown, TrendingUp, Scale, Loader2, X } from "lucide-react";
import api from "../../../shared/services/axios";
import { showToast } from "../../../components/toastStore";

const createClientRequestId = () =>
  globalThis.crypto?.randomUUID?.() ||
  `${Date.now()}-${Math.random().toString(36).slice(2)}`;

const parseAmountPaise = (value) => {
  if (!/^\d+(?:\.\d{1,2})?$/.test(value)) return null;

  const [rupees, paise = ""] = value.split(".");
  const amountPaise = Number(rupees) * 100 + Number(paise.padEnd(2, "0"));
  return Number.isSafeInteger(amountPaise) ? amountPaise : null;
};

const formatAmountPaise = (amountPaise) => {
  const sign = amountPaise < 0 ? "-" : "";
  const absoluteAmountPaise = Math.abs(amountPaise);
  const rupees = Math.floor(absoluteAmountPaise / 100);
  const paise = String(absoluteAmountPaise % 100).padStart(2, "0");
  return `${sign}₹${rupees}.${paise}`;
};

export default function FriendSummaryPanel({
  friend,
  youOwe,
  theyOwe,
  netBalance,
  onSettle,
}) {
  const navigate = useNavigate();
  const [settling, setSettling] = useState(false);
  const [settleModalOpen, setSettleModalOpen] = useState(false);
  const [settlementAmount, setSettlementAmount] = useState("");
  const [clientRequestId, setClientRequestId] = useState("");
  const availableAmountPaise = parseAmountPaise(Math.abs(netBalance).toFixed(2)) || 0;
  const requestedAmountPaise = parseAmountPaise(settlementAmount);

  const openSettleModal = () => {
    if (netBalance >= 0) return;

    const availablePaise = parseAmountPaise(Math.abs(netBalance).toFixed(2)) || 0;
    setSettlementAmount(
      `${Math.floor(availablePaise / 100)}.${String(availablePaise % 100).padStart(2, "0")}`,
    );
    setClientRequestId(createClientRequestId());
    setSettleModalOpen(true);
  };

  const closeSettleModal = () => {
    setSettleModalOpen(false);
    setClientRequestId("");
  };

  const handleSettle = async () => {
    if (
      requestedAmountPaise === null ||
      requestedAmountPaise <= 0 ||
      requestedAmountPaise > availableAmountPaise
    ) return;

    try {
      setSettling(true);
      await api.post("/settlements", {
        friendId: friend._id,
        amount: `${Math.floor(requestedAmountPaise / 100)}.${String(requestedAmountPaise % 100).padStart(2, "0")}`,
        clientRequestId,
      });
      showToast(
        `Settlement request of ${formatAmountPaise(requestedAmountPaise)} sent!`,
        "success",
      );
      closeSettleModal();
      if (onSettle) onSettle();
    } catch (err) {
      showToast(err.response?.data?.message || "Settlement failed", "error");
    } finally {
      setSettling(false);
    }
  };

  const netColor =
    netBalance > 0
      ? "from-emerald-500/20 to-teal-500/10 border-emerald-500/20 text-emerald-400"
      : netBalance < 0
      ? "from-red-500/20 to-orange-500/10 border-red-500/20 text-red-400"
      : "from-white/[0.04] to-white/[0.02] border-white/[0.08] text-gray-400";

  return (
    <div className="col-span-12 lg:col-span-4 space-y-4 w-full">

      {/* Back button */}
      <button
        onClick={() => navigate("/friends")}
        className="flex items-center gap-2 text-sm text-gray-400 hover:text-emerald-400 transition group"
      >
        <ArrowLeft className="w-4 h-4 group-hover:-translate-x-1 transition-transform" />
        Back to friends
      </button>

      {/* Friend Info */}
      <div className="glass rounded-2xl p-5">
        <div className="flex items-center gap-4">
          {friend.avatar?.url ? (
            <img
              src={friend.avatar.url}
              alt={friend.name}
              className="w-14 h-14 rounded-full object-cover shadow-glow ring-2 ring-emerald-500/20 ring-offset-2 ring-offset-surface-300"
            />
          ) : (
            <div className="w-14 h-14 rounded-full bg-gradient-to-br from-emerald-500 to-teal-600 text-white flex items-center justify-center text-xl font-semibold shadow-glow ring-2 ring-emerald-500/20 ring-offset-2 ring-offset-surface-300">
              {friend.name[0]}
            </div>
          )}
          <div>
            <p className="text-lg font-semibold text-gray-100">{friend.name}</p>
            <p className="text-sm text-gray-500">@{friend.username}</p>
          </div>
        </div>
      </div>

      {/* You owe */}
      <div className="glass rounded-2xl p-4 border-l-2 border-l-red-500">
        <div className="flex items-center gap-2 mb-1">
          <TrendingDown className="w-4 h-4 text-red-400" />
          <p className="text-sm text-gray-500">You owe</p>
        </div>
        <p className="text-xl font-semibold text-red-400">
          ₹{youOwe}
        </p>
      </div>

      {/* They owe */}
      <div className="glass rounded-2xl p-4 border-l-2 border-l-emerald-500">
        <div className="flex items-center gap-2 mb-1">
          <TrendingUp className="w-4 h-4 text-emerald-400" />
          <p className="text-sm text-gray-500">They owe you</p>
        </div>
        <p className="text-xl font-semibold text-emerald-400">
          ₹{theyOwe}
        </p>
      </div>

      {/* Net */}
      <div className={`rounded-2xl p-4 bg-gradient-to-br border ${netColor}`}>
        <div className="flex items-center gap-2 mb-1">
          <Scale className="w-4 h-4" />
          <p className="text-sm opacity-80">Net balance</p>
        </div>
        <p className="text-xl font-semibold">
          {netBalance === 0
            ? "₹0 — All settled"
            : netBalance > 0
            ? `You get ₹${netBalance}`
            : `You owe ₹${Math.abs(netBalance)}`}
        </p>
      </div>

      {/* Settle */}
      <button
        onClick={openSettleModal}
        disabled={netBalance >= 0 || settling}
        className={`w-full h-14 rounded-xl font-medium text-sm transition-all duration-300 flex items-center justify-center gap-2 ${
          netBalance >= 0
            ? "bg-white/[0.04] text-gray-600 cursor-not-allowed"
            : settling
            ? "bg-emerald-500/30 text-emerald-300 cursor-wait"
            : "bg-gradient-to-r from-emerald-500 to-teal-500 text-white hover:from-emerald-400 hover:to-teal-400 shadow-glow hover:shadow-glow-lg"
        }`}
      >
        {settling ? (
          <>
            <Loader2 className="w-4 h-4 animate-spin" />
            Sending...
          </>
        ) : (
          "Settle up"
        )}
      </button>

      {settleModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          onClick={() => {
            if (!settling) closeSettleModal();
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="settle-up-title"
            className="w-full max-w-md rounded-2xl border border-white/10 bg-surface-300 p-6 shadow-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            <form
              onSubmit={(event) => {
                event.preventDefault();
                handleSettle();
              }}
            >
              <div className="mb-5 flex items-center justify-between">
                <h2 id="settle-up-title" className="text-lg font-semibold text-gray-100">
                  Settle up with {friend.name}
                </h2>
                <button
                  type="button"
                  aria-label="Close settle-up dialog"
                  onClick={closeSettleModal}
                  disabled={settling}
                  className="text-gray-400 transition hover:text-white disabled:opacity-50"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              <label htmlFor="settlement-amount" className="mb-2 block text-sm text-gray-300">
                Payment amount
              </label>
              <input
                id="settlement-amount"
                type="text"
                inputMode="decimal"
                value={settlementAmount}
                onChange={(event) => setSettlementAmount(event.target.value)}
                className="w-full rounded-xl border border-white/10 bg-white/[0.04] px-4 py-3 text-gray-100 outline-none focus:border-emerald-500/50"
              />
              <p className="mt-2 text-xs text-gray-400">
                Available: {formatAmountPaise(availableAmountPaise)}
              </p>
              <p className="mt-1 text-sm text-gray-300" aria-live="polite">
                Remaining after this payment:{" "}
                {requestedAmountPaise === null
                  ? "—"
                  : formatAmountPaise(availableAmountPaise - requestedAmountPaise)}
              </p>
              <div className="mt-6 flex justify-end gap-3">
                <button
                  type="button"
                  onClick={closeSettleModal}
                  disabled={settling}
                  className="rounded-xl px-4 py-2 text-sm text-gray-300 transition hover:bg-white/[0.06] disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={
                    settling ||
                    requestedAmountPaise === null ||
                    requestedAmountPaise <= 0 ||
                    requestedAmountPaise > availableAmountPaise
                  }
                  className="flex items-center gap-2 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-500 px-4 py-2 text-sm font-medium text-white transition disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {settling && <Loader2 className="h-4 w-4 animate-spin" />}
                  {settling ? "Sending..." : "Send request"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
