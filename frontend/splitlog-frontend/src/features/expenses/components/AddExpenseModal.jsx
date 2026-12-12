import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  CalendarDays,
  Divide,
  FileText,
  MapPin,
  Plus,
  Trash2,
  UserPlus,
  X,
} from "lucide-react";
import api from "../../../shared/services/axios";
import { showToast } from "../../../components/toastStore";
import { extractData } from "../../../shared/utils/apiHelper";
import { useAuth } from "../../../modules/auth/hooks/useAuth";
import { useGroups } from "../../groups/hooks/useGroups";
import { groupApi } from "../../groups/services/groupApi";
import {
  amountToPaise,
  buildExpenseEditPayload,
  buildExpensePayload,
  createExpenseResetState,
  paiseToAmount,
} from "./expenseModalHelpers";

const CATEGORIES = [
  { value: "food", label: "Food", emoji: "🍔" },
  { value: "travel", label: "Travel", emoji: "✈️" },
  { value: "rent", label: "Rent", emoji: "🏠" },
  { value: "shopping", label: "Shopping", emoji: "🛍️" },
  { value: "other", label: "Other", emoji: "📌" },
];

const createClientRequestId = () =>
  globalThis.crypto?.randomUUID?.() ||
  `${Date.now()}-${Math.random().toString(36).slice(2)}`;

const getId = (value) => {
  if (value && typeof value === "object") return String(value._id || value.id || "");
  return value == null ? "" : String(value);
};

const getLocalDateTime = (date = new Date()) => {
  const tzOffset = date.getTimezoneOffset() * 60000;
  return new Date(date.getTime() - tzOffset).toISOString().slice(0, 16);
};

const isValidMoney = (value) => /^\d+(?:\.\d{1,2})?$/.test(String(value));

export default function AddExpenseModal({
  open,
  onClose,
  existingExpense,
  onSuccess,
  initialType = "friends",
  initialGroupId = "",
  initialFriendIds = [],
  lockType = false,
  onSubmit,
}) {
  const { user } = useAuth();
  const payerId = getId(user?._id || user?.id);
  const initialFriendIdsKey = initialFriendIds.map(getId).filter(Boolean).join(",");
  const { groups, error: groupsError, fetchGroups } = useGroups();
  const [type, setType] = useState(initialType);
  const [groupId, setGroupId] = useState(getId(initialGroupId));
  const [friends, setFriends] = useState([]);
  const [groupMembers, setGroupMembers] = useState([]);
  const [eligibleGroups, setEligibleGroups] = useState([]);
  const [groupListError, setGroupListError] = useState("");
  const [loadingFriends, setLoadingFriends] = useState(false);
  const [loadingGroups, setLoadingGroups] = useState(false);
  const [loadingMembers, setLoadingMembers] = useState(false);
  const [totalAmount, setTotalAmount] = useState("");
  const [description, setDescription] = useState("");
  const [location, setLocation] = useState("");
  const [category, setCategory] = useState("other");
  const [expenseDate, setExpenseDate] = useState("");
  const [selectedIds, setSelectedIds] = useState([]);
  const [friendToAdd, setFriendToAdd] = useState("");
  const [splitAmounts, setSplitAmounts] = useState({});
  const [validationError, setValidationError] = useState("");
  const [previewError, setPreviewError] = useState("");
  const [previewLoading, setPreviewLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [clientRequestId, setClientRequestId] = useState("");
  const amountInputRef = useRef(null);
  const friendPresetPendingRef = useRef(false);
  const initialGroupSelectionPendingRef = useRef(false);
  const previewControllerRef = useRef(null);
  const previewSequenceRef = useRef(0);
  const submittingRef = useRef(false);
  const prevOpenRef = useRef(false);

  const editGroupId = getId(existingExpense?.group?._id || existingExpense?.group?.id || existingExpense?.group);
  const effectiveType = existingExpense ? (editGroupId ? "group" : "friends") : type;
  const effectiveGroupId = existingExpense ? editGroupId : groupId;
  const currentParticipants = effectiveType === "group" ? groupMembers : friends;
  const currentParticipantIds = useMemo(
    () => currentParticipants.map(getId).filter(Boolean),
    [currentParticipants],
  );
  const currentParticipantSet = useMemo(
    () => new Set(currentParticipantIds),
    [currentParticipantIds],
  );
  const activeGroupOptions = eligibleGroups;
  const selectedIdsInList = useMemo(
    () => selectedIds.filter((id) => currentParticipantSet.has(id) && id !== payerId),
    [currentParticipantSet, payerId, selectedIds],
  );
  const availableFriends = useMemo(
    () =>
      friends.filter(
        (friend) =>
          getId(friend) !== payerId &&
          !selectedIdsInList.includes(getId(friend)),
      ),
    [friends, payerId, selectedIdsInList],
  );
  const splitTotalPaise = selectedIdsInList.reduce(
    (sum, id) => sum + (Number.isNaN(amountToPaise(splitAmounts[id])) ? 0 : amountToPaise(splitAmounts[id])),
    0,
  );
  const totalAmountPaise = amountToPaise(totalAmount);
  const payerSharePaise =
    totalAmount && Number(totalAmount) > 0 && !Number.isNaN(totalAmountPaise)
      ? Math.max(0, totalAmountPaise - splitTotalPaise)
      : 0;
  const remainingToAssign =
    totalAmount && Number(totalAmount) > 0 && !Number.isNaN(totalAmountPaise)
      ? Math.max(0, totalAmountPaise - splitTotalPaise)
      : 0;
  const payerShare = paiseToAmount(payerSharePaise);

  const cancelPreview = useCallback(() => {
    previewSequenceRef.current += 1;
    previewControllerRef.current?.abort();
    previewControllerRef.current = null;
    setPreviewLoading(false);
  }, []);

  const resetForm = useCallback(
    (nextType, nextGroupId, nextFriends = friends, nextMembers = groupMembers) => {
      cancelPreview();
      const reset = createExpenseResetState({
        type: nextType,
        payerId,
        friendIds: nextFriends.map(getId),
        memberIds: nextMembers.map(getId),
      });
      setSelectedIds(reset.selectedIds);
      setSplitAmounts(reset.splitAmounts);
      setFriendToAdd("");
      setTotalAmount("");
      setDescription("");
      setLocation("");
      setCategory("other");
      setExpenseDate(getLocalDateTime());
      setValidationError("");
      setPreviewError("");
      setGroupId(nextGroupId);
    },
    [cancelPreview, friends, groupMembers, payerId],
  );

  const closeModal = useCallback(() => {
    cancelPreview();
    setClientRequestId(createClientRequestId());
    onClose();
  }, [cancelPreview, onClose]);

  useEffect(() => {
    if (!open) {
      if (prevOpenRef.current) {
        cancelPreview();
        setClientRequestId(createClientRequestId());
        friendPresetPendingRef.current = false;
        initialGroupSelectionPendingRef.current = false;
        setTotalAmount("");
        setDescription("");
        setLocation("");
        setCategory("other");
        setSelectedIds([]);
        setSplitAmounts({});
        setExpenseDate("");
        setValidationError("");
        setPreviewError("");
      }
      prevOpenRef.current = false;
      return;
    }

    if (!prevOpenRef.current) {
      setClientRequestId(createClientRequestId());
      friendPresetPendingRef.current = !existingExpense;
      initialGroupSelectionPendingRef.current =
        !existingExpense && initialType === "group" && Boolean(initialGroupId);
      const nextType = existingExpense
        ? (editGroupId ? "group" : "friends")
        : initialType;
      const nextGroupId = existingExpense ? editGroupId : getId(initialGroupId);
      setType(nextType);
      setGroupId(nextGroupId);
      amountInputRef.current?.focus();
    }
    prevOpenRef.current = true;
  }, [
    cancelPreview,
    editGroupId,
    existingExpense,
    initialGroupId,
    initialType,
    open,
  ]);

  useEffect(() => {
    if (!open) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === "Escape") closeModal();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [closeModal, open]);

  useEffect(() => {
    if (!open) return undefined;
    let active = true;
    const loadFriends = async () => {
      try {
        setLoadingFriends(true);
        if (effectiveType === "group") return;
        const response = await api.get("/friends");
        if (active) {
          const loadedFriends = extractData(response);
          const friendList = Array.isArray(loadedFriends) ? loadedFriends : [];
          setFriends(friendList);
          if (friendPresetPendingRef.current && initialFriendIdsKey) {
            const reset = createExpenseResetState({
              type: "friends",
              payerId,
              friendIds: friendList.map(getId),
              initialFriendIds: initialFriendIdsKey.split(","),
            });
            setSelectedIds(reset.selectedIds);
            setSplitAmounts(reset.splitAmounts);
            friendPresetPendingRef.current = false;
          }
        }
      } catch {
        if (active) {
          setFriends([]);
          showToast("Failed to load friends.", "error");
        }
      } finally {
        if (active) setLoadingFriends(false);
      }
    };
    loadFriends();
    return () => {
      active = false;
    };
  }, [effectiveType, initialFriendIdsKey, open, payerId]);

  useEffect(() => {
    if (!open || effectiveType !== "group") return undefined;
    let active = true;
    const loadGroups = async () => {
      setLoadingGroups(true);
      setGroupListError("");
      try {
        const groupList = await fetchGroups();
        if (!active) return;
        const checkedGroups = await Promise.all(
          (Array.isArray(groupList) ? groupList : []).map(async (group) => {
            let details = group;
            if (!Array.isArray(group.members)) {
              const response = await groupApi.getGroupDetails(getId(group));
              details = response?.data || response;
            }
            const members = Array.isArray(details?.members) ? details.members : [];
            const payerMember = members.find((member) => getId(member) === payerId);
            return payerMember && (!payerMember.status || payerMember.status === "active")
              ? group
              : null;
          }),
        );
        if (active) setEligibleGroups(checkedGroups.filter(Boolean));
      } catch (error) {
        if (active) {
          const message = error.response?.data?.message || groupsError || "Failed to load groups.";
          setGroupListError(message);
          showToast(message, "error");
        }
      } finally {
        if (active) setLoadingGroups(false);
      }
    };
    loadGroups();
    return () => {
      active = false;
    };
  }, [effectiveType, fetchGroups, groupsError, open, payerId]);

  useEffect(() => {
    if (!open || effectiveType !== "group" || !effectiveGroupId) {
      setGroupMembers([]);
      return undefined;
    }
    let active = true;
    const loadMembers = async () => {
      try {
        setLoadingMembers(true);
        const response = await groupApi.getGroupDetails(effectiveGroupId);
        const data = response?.data || response;
        const members = (Array.isArray(data?.members) ? data.members : [])
          .filter((member) => !member.status || member.status === "active")
          .map((member) => ({ ...member, _id: getId(member) }));
        if (active) {
          setGroupMembers(members);
          if (existingExpense) {
            const ids = existingExpense.participants
              .filter((participant) => !participant.isPayer)
              .map((participant) => getId(participant.userId))
              .filter((id) => members.some((member) => getId(member) === id));
            const amounts = Object.fromEntries(
              existingExpense.participants
                .filter((participant) => !participant.isPayer)
                .map((participant) => [getId(participant.userId), String(participant.amount)]),
            );
            setSelectedIds(ids);
            setSplitAmounts(amounts);
          } else if (initialGroupSelectionPendingRef.current) {
            const reset = createExpenseResetState({
              type: "group",
              payerId,
              memberIds: members.map(getId),
            });
            setSelectedIds(reset.selectedIds);
            setSplitAmounts(reset.splitAmounts);
            initialGroupSelectionPendingRef.current = false;
          } else {
            setSelectedIds([]);
            setSplitAmounts({});
          }
        }
      } catch (error) {
        if (active) {
          setGroupMembers([]);
          setValidationError(error.response?.data?.message || "Failed to load group members.");
        }
      } finally {
        if (active) setLoadingMembers(false);
      }
    };
    loadMembers();
    return () => {
      active = false;
    };
  }, [effectiveGroupId, effectiveType, existingExpense, open, payerId]);

  useEffect(() => {
    if (!open || existingExpense) return;
    const date = getLocalDateTime();
    setExpenseDate((current) => current || date);
  }, [existingExpense, open]);

  useEffect(() => {
    if (!availableFriends.some((friend) => getId(friend) === friendToAdd)) {
      setFriendToAdd(getId(availableFriends[0]));
    }
  }, [availableFriends, friendToAdd]);

  useEffect(() => {
    if (!open || !existingExpense) return;
    setTotalAmount(String(existingExpense.totalAmount ?? ""));
    setDescription(existingExpense.title === "Expense" ? "" : existingExpense.title || "");
    setLocation(existingExpense.notes || "");
    setCategory(existingExpense.category || "other");
    setExpenseDate(
      getLocalDateTime(new Date(existingExpense.date || existingExpense.createdAt || Date.now())),
    );
    const participants = existingExpense.participants || [];
    const ids = participants
      .filter((participant) => !participant.isPayer)
      .map((participant) => getId(participant.userId));
    const amounts = Object.fromEntries(
      participants
        .filter((participant) => !participant.isPayer)
        .map((participant) => [getId(participant.userId), String(participant.amount)]),
    );
    if (!editGroupId) {
      setSelectedIds(ids);
      setSplitAmounts(amounts);
    }
  }, [editGroupId, existingExpense, open]);

  if (!open) return null;

  const changeType = (nextType) => {
    if (lockType || existingExpense || nextType === type) return;
    friendPresetPendingRef.current = false;
    initialGroupSelectionPendingRef.current = false;
    setType(nextType);
    setGroupMembers([]);
    resetForm(nextType, nextType === "group" ? "" : "");
  };

  const changeGroup = (nextGroupId) => {
    if (existingExpense || nextGroupId === groupId) return;
    initialGroupSelectionPendingRef.current = false;
    resetForm("group", nextGroupId, friends, []);
    setGroupMembers([]);
  };

  const toggleParticipant = (participantId) => {
    if (!currentParticipantSet.has(participantId) || participantId === payerId) return;
    const isSelected = selectedIdsInList.includes(participantId);
    setSelectedIds((previous) =>
      isSelected
        ? previous.filter((id) => id !== participantId)
        : [...previous, participantId],
    );
    setSplitAmounts((previous) => {
      if (!isSelected) return { ...previous, [participantId]: "" };
      const next = { ...previous };
      delete next[participantId];
      return next;
    });
    setValidationError("");
  };

  const addFriend = () => {
    if (friendToAdd) toggleParticipant(friendToAdd);
  };

  const updateSplitAmount = (participantId, value) => {
    if (!currentParticipantSet.has(participantId) || !selectedIdsInList.includes(participantId)) return;
    setSplitAmounts((previous) => ({ ...previous, [participantId]: value }));
    setValidationError("");
    setPreviewError("");
  };

  const splitEqually = async () => {
    if (!isValidMoney(totalAmount) || Number(totalAmount) <= 0) {
      setPreviewError("Enter a valid amount first.");
      return;
    }
    if (!payerId || !currentParticipantSet.has(payerId)) {
      setPreviewError("The payer must be an active participant.");
      return;
    }
    if (selectedIdsInList.length === 0 && effectiveType !== "group") {
      setPreviewError("Select at least one participant to split with.");
      return;
    }

    cancelPreview();
    const sequence = previewSequenceRef.current;
    const controller = new AbortController();
    previewControllerRef.current = controller;
    setPreviewLoading(true);
    setPreviewError("");
    try {
      const { data } = await api.post(
        "/expenses/split-preview",
        {
          totalAmount: Number(totalAmount),
          participants: [payerId, ...selectedIdsInList],
          strategy: "equal",
        },
        { signal: controller.signal },
      );
      if (controller.signal.aborted || sequence !== previewSequenceRef.current) return;
      const amounts = new Map(
        data.splits.map((split) => [getId(split.userId), split.amount]),
      );
      setSplitAmounts((previous) => {
        const next = { ...previous };
        selectedIdsInList.forEach((id) => {
          if (amounts.has(id)) next[id] = String(amounts.get(id));
        });
        return next;
      });
    } catch (error) {
      if (controller.signal.aborted || sequence !== previewSequenceRef.current) return;
      const message = error.response?.data?.message || "Failed to calculate the split.";
      setPreviewError(message);
      showToast(message, "error");
    } finally {
      if (sequence === previewSequenceRef.current) {
        previewControllerRef.current = null;
        setPreviewLoading(false);
      }
    }
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (submittingRef.current) return;
    setValidationError("");
    const amountIsValid = isValidMoney(totalAmount) && Number(totalAmount) > 0;
    if (!amountIsValid) {
      setValidationError("Enter a valid amount with no more than two decimal places.");
      return;
    }
    const trimmedDescription = description.trim();
    if (!trimmedDescription) {
      setValidationError("Description is required.");
      return;
    }
    if (trimmedDescription.length > 100) {
      setValidationError("Description must be no more than 100 characters.");
      return;
    }
    if (effectiveType === "group" && !effectiveGroupId) {
      setValidationError("Select a group.");
      return;
    }
    if (!payerId || !currentParticipantSet.has(payerId)) {
      setValidationError("The payer must be an active participant.");
      return;
    }
    if (selectedIdsInList.some((id) => !isValidMoney(splitAmounts[id]) || Number(splitAmounts[id]) < 0)) {
      setValidationError("Enter a valid split amount with no more than two decimal places for each participant.");
      return;
    }
    if (splitTotalPaise > totalAmountPaise) {
      setValidationError("Participant shares cannot exceed the total amount.");
      return;
    }
    if (selectedIds.some((id) => !currentParticipantSet.has(id))) {
      setValidationError("Remove participants who are no longer available.");
      return;
    }
    if (effectiveType === "group" && payerSharePaise < 0) {
      setValidationError("The payer's share must be a valid amount.");
      return;
    }

    const dateValue = expenseDate
      ? new Date(expenseDate).toISOString()
      : new Date().toISOString();
    const payloadArgs = {
      type: effectiveType,
      payerId,
      totalAmount,
      selectedIds: selectedIdsInList,
      currentParticipantIds,
      splitAmounts,
      description: trimmedDescription,
      location,
      category,
      date: dateValue,
      clientRequestId,
    };
    const payload = existingExpense
      ? buildExpenseEditPayload(payloadArgs)
      : buildExpensePayload(payloadArgs);

    submittingRef.current = true;
    setSubmitting(true);
    try {
      if (existingExpense) {
        await api.patch(`/expenses/${existingExpense.id}/editExpense`, payload);
        showToast("Expense updated successfully!", "success");
      } else if (effectiveType === "group") {
        const result = onSubmit
          ? await onSubmit(payload)
          : await groupApi.createGroupExpense(effectiveGroupId, payload).then((response) => ({
              success: true,
              data: response.data,
            }));
        if (!result?.success) {
          throw new Error(result?.error || "Failed to save group expense");
        }
        showToast("Group expense added successfully!", "success");
      } else {
        await api.post("/expenses", payload);
        showToast("Expense added successfully!", "success");
      }
      setClientRequestId(createClientRequestId());
      if (onSuccess) await onSuccess();
      closeModal();
    } catch (error) {
      const message =
        error.response?.data?.message ||
        error.message ||
        "Failed to save expense";
      setValidationError(message);
      showToast(message, "error");
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const payer = currentParticipants.find((participant) => getId(participant) === payerId) || user;
  const noGroups = !loadingGroups && !groupsError && !groupListError && activeGroupOptions.length === 0;
  const groupName = activeGroupOptions.find((group) => getId(group) === effectiveGroupId)?.name ||
    groups.find((group) => getId(group) === effectiveGroupId)?.name;

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center p-2 sm:p-4"
      onClick={closeModal}
    >
      <div className="absolute inset-0 bg-black/60" />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="expense-modal-title"
        onClick={(event) => event.stopPropagation()}
        className="relative flex max-h-[92vh] w-full max-w-lg min-w-0 flex-col overflow-hidden rounded-2xl glass-strong animate-slideUp"
      >
        <div className="flex items-center justify-between border-b border-white/[0.06] px-4 py-4 sm:px-6">
          <h2 id="expense-modal-title" className="text-lg font-semibold text-gray-100">
            {existingExpense ? "Edit Expense" : "Add Expense"}
          </h2>
          <button
            type="button"
            onClick={closeModal}
            aria-label="Close expense modal"
            className="rounded-lg p-2 text-gray-500 transition hover:bg-white/[0.05] hover:text-gray-300"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <div className="min-w-0 space-y-4 overflow-y-auto px-4 py-5 sm:px-6">
            <div className="grid grid-cols-2 rounded-xl border border-white/[0.08] bg-white/[0.03] p-1" role="tablist" aria-label="Expense type">
                {[
                  ["friends", "With friends"],
                  ["group", "In a group"],
                ].map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    role="tab"
                    aria-selected={effectiveType === value}
                    disabled={lockType || Boolean(existingExpense)}
                    onClick={() => changeType(value)}
                    className={`min-w-0 rounded-lg px-2 py-2 text-sm font-medium transition ${
                      effectiveType === value
                        ? "bg-emerald-500/20 text-emerald-300"
                        : "text-gray-400 hover:text-gray-200"
                    } disabled:cursor-default`}
                  >
                    {label}
                  </button>
                ))}
            </div>

            {effectiveType === "group" && (
              <div className="space-y-1.5">
                <label htmlFor="expense-group" className="block text-xs font-semibold uppercase tracking-wider text-gray-500">
                  Group *
                </label>
                {existingExpense ? (
                  <p className="rounded-xl border border-white/[0.08] bg-white/[0.04] px-3 py-3 text-sm text-gray-300">
                    {groupName || existingExpense.group?.name || "Selected group"}
                  </p>
                ) : (
                  <select
                    id="expense-group"
                    value={effectiveGroupId}
                    onChange={(event) => changeGroup(event.target.value)}
                    disabled={lockType || loadingGroups || noGroups}
                    className="h-11 w-full min-w-0 rounded-xl border border-white/[0.08] bg-white/[0.04] px-3 text-sm text-gray-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/40 disabled:opacity-60"
                  >
                    <option value="" className="bg-surface-300">
                      {loadingGroups ? "Loading groups..." : noGroups ? "No active groups" : "Select a group"}
                    </option>
                    {activeGroupOptions.map((group) => (
                      <option key={getId(group)} value={getId(group)} className="bg-surface-300">
                        {group.name}
                      </option>
                    ))}
                  </select>
                )}
                {noGroups && (
                  <p className="text-xs text-gray-500" role="status">
                    You are not in any group yet
                  </p>
                )}
                {(groupsError || groupListError) && (
                  <p className="text-xs text-red-400" role="alert">{groupsError || groupListError}</p>
                )}
                {lockType && !existingExpense && groupName && (
                  <p className="text-xs text-gray-500">This expense is for {groupName}.</p>
                )}
              </div>
            )}

            {validationError && (
              <p className="rounded-xl border border-red-500/20 bg-red-500/10 px-4 py-2.5 text-xs text-red-400" role="alert">
                {validationError}
              </p>
            )}

            <div className="space-y-1.5">
              <label htmlFor="expense-amount" className="block text-xs font-semibold uppercase tracking-wider text-gray-500">
                Total Amount *
              </label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm font-medium text-gray-500">₹</span>
                <input
                  ref={amountInputRef}
                  id="expense-amount"
                  type="number"
                  min="0"
                  step="0.01"
                  value={totalAmount}
                  onChange={(event) => setTotalAmount(event.target.value)}
                  onWheel={(event) => event.currentTarget.blur()}
                  placeholder="0.00"
                  className="h-11 w-full rounded-xl border border-white/[0.08] bg-white/[0.04] pl-10 pr-4 text-sm text-gray-100 placeholder-gray-600 focus:outline-none focus:ring-2 focus:ring-emerald-500/40 [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none [-moz-appearance:textfield]"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="expense-description" className="block text-xs font-semibold uppercase tracking-wider text-gray-500">
                Description *
              </label>
              <div className="relative">
                <FileText className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
                <input
                  id="expense-description"
                  type="text"
                  maxLength="100"
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  placeholder="Dinner, movie tickets, etc."
                  className="h-11 w-full rounded-xl border border-white/[0.08] bg-white/[0.04] pl-10 pr-4 text-sm text-gray-100 placeholder-gray-600 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                />
              </div>
            </div>

            {effectiveType === "friends" && (
              <div className="space-y-1.5">
                <label htmlFor="expense-location" className="block text-xs font-semibold uppercase tracking-wider text-gray-500">
                  Location (optional)
                </label>
                <div className="relative">
                  <MapPin className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
                  <input
                    id="expense-location"
                    type="text"
                    value={location}
                    onChange={(event) => setLocation(event.target.value)}
                    placeholder="Restaurant, city, etc."
                    className="h-11 w-full rounded-xl border border-white/[0.08] bg-white/[0.04] pl-10 pr-4 text-sm text-gray-100 placeholder-gray-600 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                  />
                </div>
              </div>
            )}

            {effectiveType === "friends" && (
              <div className="space-y-1.5">
                <label htmlFor="expense-date" className="block text-xs font-semibold uppercase tracking-wider text-gray-500">
                  Date &amp; Time
                </label>
                <div className="relative">
                  <CalendarDays className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
                  <input
                    id="expense-date"
                    type="datetime-local"
                    value={expenseDate}
                    onChange={(event) => setExpenseDate(event.target.value)}
                    className="h-11 w-full min-w-0 rounded-xl border border-white/[0.08] bg-white/[0.04] pl-10 pr-2 text-sm text-gray-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/40 [color-scheme:dark]"
                  />
                </div>
              </div>
            )}

            <fieldset className="space-y-2">
              <legend className="mb-2 text-xs font-semibold uppercase tracking-wider text-gray-500">
                Category
              </legend>
              <div className="flex flex-wrap gap-2">
                {CATEGORIES.map((item) => (
                  <button
                    key={item.value}
                    type="button"
                    aria-pressed={category === item.value}
                    onClick={() => setCategory(item.value)}
                    className={`flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium transition ${
                      category === item.value
                        ? "bg-emerald-500/20 text-emerald-400 ring-1 ring-emerald-500/30"
                        : "bg-white/[0.04] text-gray-400 hover:bg-white/[0.08]"
                    }`}
                  >
                    <span>{item.emoji}</span>
                    {item.label}
                  </button>
                ))}
              </div>
            </fieldset>

            <div className="h-px bg-white/[0.06]" />

            <section aria-label="Participants and split" className="min-w-0 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-gray-500">
                  Split {effectiveType === "group" ? "with members" : "with friends"}
                </h3>
                <div className="flex items-center gap-3">
                  {(selectedIdsInList.length > 0 ||
                    (effectiveType === "group" && currentParticipantSet.has(payerId))) && (
                    <button
                      type="button"
                      onClick={splitEqually}
                      disabled={previewLoading || !currentParticipantSet.has(payerId)}
                      className="flex items-center gap-1 text-xs font-medium text-sky-400 transition hover:text-sky-300 disabled:opacity-50"
                    >
                      {previewLoading ? "Calculating..." : <><Divide className="h-3.5 w-3.5" />Split equally</>}
                    </button>
                  )}
                  {effectiveType === "friends" && (
                    <div className="flex min-w-0 items-center gap-1.5">
                      <label htmlFor="expense-friend-to-add" className="sr-only">
                        Select a friend to add
                      </label>
                      <select
                        id="expense-friend-to-add"
                        value={friendToAdd}
                        onChange={(event) => setFriendToAdd(event.target.value)}
                        disabled={loadingFriends || availableFriends.length === 0}
                        className="h-8 min-w-0 max-w-36 rounded-lg border border-white/[0.08] bg-white/[0.04] px-2 text-xs text-gray-200 disabled:opacity-50"
                      >
                        {availableFriends.length === 0 && <option value="">No friends available</option>}
                        {availableFriends.map((friend) => (
                          <option key={getId(friend)} value={getId(friend)} className="bg-surface-300">
                            {friend.name || friend.username}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={addFriend}
                        disabled={loadingFriends || availableFriends.length === 0}
                        className="flex shrink-0 items-center gap-1 text-xs font-medium text-emerald-400 transition hover:text-emerald-300 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <UserPlus className="h-3.5 w-3.5" />
                        Add
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {previewError && <p className="text-xs text-red-400" role="alert">{previewError}</p>}
              {(loadingFriends && effectiveType === "friends") || (loadingMembers && effectiveType === "group") ? (
                <p className="py-3 text-center text-xs text-gray-500">Loading participants...</p>
              ) : (
                <div className="min-w-0 space-y-2">
                  <div className="flex min-w-0 items-center gap-2 rounded-xl border border-emerald-500/15 bg-emerald-500/[0.05] px-3 py-2">
                    <span className="min-w-0 flex-1 truncate text-sm text-gray-200">{payer?.name || "You"} (you)</span>
                    <span className="shrink-0 text-xs text-emerald-300">
                        ₹{payerShare.toFixed(2)} · payer
                    </span>
                  </div>
                  {selectedIdsInList.map((id) => {
                    const participant = currentParticipants.find((item) => getId(item) === id);
                    return (
                      <div key={id} className="flex min-w-0 items-center gap-2 rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-2">
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm text-gray-200">{participant?.name || participant?.username || id}</p>
                          {participant?.username && <p className="truncate text-[10px] text-gray-600">@{participant.username}</p>}
                        </div>
                        <label htmlFor={`split-${id}`} className="sr-only">
                          Split amount for {participant?.name || "participant"}
                        </label>
                        <div className="relative w-24 shrink-0">
                          <span className="absolute left-2 top-1/2 -translate-y-1/2 text-xs text-gray-500">₹</span>
                          <input
                            id={`split-${id}`}
                            type="number"
                            min="0"
                            step="0.01"
                            value={splitAmounts[id] || ""}
                            onChange={(event) => updateSplitAmount(id, event.target.value)}
                            onWheel={(event) => event.currentTarget.blur()}
                            placeholder="0.00"
                            className="h-9 w-full rounded-lg border border-white/[0.08] bg-white/[0.04] pl-6 pr-2 text-right text-xs text-gray-100 focus:outline-none focus:ring-1 focus:ring-emerald-500/40 [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none [-moz-appearance:textfield]"
                          />
                        </div>
                        <button
                          type="button"
                          aria-label={`Remove ${participant?.name || "participant"}`}
                          onClick={() => toggleParticipant(id)}
                          className="shrink-0 rounded-lg p-2 text-gray-600 transition hover:bg-red-500/10 hover:text-red-400"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    );
                  })}
                  {effectiveType === "group" && groupMembers.length > 1 && (
                    <div className="flex flex-wrap gap-2 pt-1">
                      {groupMembers
                        .filter((member) => getId(member) !== payerId && !selectedIdsInList.includes(getId(member)))
                        .map((member) => (
                          <button
                            key={getId(member)}
                            type="button"
                            onClick={() => toggleParticipant(getId(member))}
                            className="rounded-lg border border-white/[0.08] px-3 py-1.5 text-xs text-gray-400 hover:text-gray-200"
                          >
                            Add {member.name || member.username}
                          </button>
                        ))}
                    </div>
                  )}
                  {selectedIdsInList.length === 0 && (
                    <p className="py-2 text-center text-xs text-gray-600">
                      No participants selected — the full amount is yours.
                    </p>
                  )}
                </div>
              )}
            </section>

            {totalAmount && Number(totalAmount) > 0 && (
              <div className="space-y-1.5 rounded-xl border border-white/[0.06] bg-white/[0.02] p-3 text-sm">
                <div className="flex justify-between gap-3">
                  <span className="text-gray-500">Total</span>
                  <span className="text-gray-200">₹{paiseToAmount(totalAmountPaise).toFixed(2)}</span>
                </div>
                <div className="flex justify-between gap-3">
                  <span className="text-gray-500">Remaining to assign</span>
                  <span className="text-emerald-300">₹{paiseToAmount(remainingToAssign).toFixed(2)}</span>
                </div>
              </div>
            )}
          </div>

          <div className="flex gap-3 border-t border-white/[0.06] px-4 py-4 sm:px-6">
            <button
              type="button"
              onClick={closeModal}
              className="h-11 flex-1 rounded-xl border border-white/[0.08] text-sm font-medium text-gray-400 transition hover:bg-white/[0.04]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={
                submitting ||
                !totalAmount ||
                (effectiveType === "friends" && loadingFriends) ||
                (effectiveType === "group" && (!effectiveGroupId || loadingMembers))
              }
              className="flex h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-500 text-sm font-medium text-white shadow-glow transition hover:from-emerald-400 hover:to-teal-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {submitting ? (
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" />
              ) : (
                <><Plus className="h-4 w-4" />{existingExpense ? "Update Expense" : "Add Expense"}</>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}
