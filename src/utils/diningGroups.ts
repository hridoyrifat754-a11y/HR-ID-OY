import {
  BillRecord,
  BuildingSettings,
  CustomDiningGroup,
  JointMeterRecord,
  Room,
} from '../types';
import { JOINT_GROUPS, PRIMARY_WORKSPACE_ID } from '../constants';

export interface ResolvedDiningGroup {
  id: string;
  index: number;
  label: string;
  rooms: number[];
  floor: number;
  meterNo?: string;
  defaultRate?: number;
  isCustom: boolean;
}

function roundMoney(value: number): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.round(num * 100) / 100;
}

/**
 * Resolves all active dining sub-meter groups for the active workspace:
 * - For the primary Alam Khan workspace, starts from JOINT_GROUPS (minus any hidden/deleted indexes).
 * - Applies custom overrides/additions from settings.customDiningGroups.
 * - Includes any orphaned historical shared record groups so nothing ever disappears.
 */
export function resolveAllDiningGroups(
  settings: BuildingSettings,
  shared: JointMeterRecord[] = [],
  rooms: Room[] = []
): ResolvedDiningGroup[] {
  const isPrimary =
    !settings.workspaceId || settings.workspaceId === PRIMARY_WORKSPACE_ID;
  const hiddenSet = new Set<number>(
    Array.isArray(settings.hiddenDiningGroupIndexes)
      ? settings.hiddenDiningGroupIndexes.map(Number)
      : []
  );

  const map = new Map<number, ResolvedDiningGroup>();

  if (isPrimary) {
    JOINT_GROUPS.forEach((g) => {
      if (hiddenSet.has(g.index)) return;
      map.set(g.index, {
        id: `default-${g.index}`,
        index: g.index,
        label: g.label,
        rooms: [...g.rooms].sort((a, b) => a - b),
        floor: g.floor,
        isCustom: false,
      });
    });
  }

  const customGroups = Array.isArray(settings.customDiningGroups)
    ? settings.customDiningGroups
    : [];
  customGroups.forEach((cg) => {
    const idx = Number(cg.index);
    if (!Number.isFinite(idx) || idx < 1 || hiddenSet.has(idx)) return;
    map.set(idx, {
      id: cg.id || `custom-${idx}`,
      index: idx,
      label: cg.label || `ডাইনিং সাবমিটার ${idx}`,
      rooms: Array.from(new Set((cg.rooms || []).map(Number).filter((n) => n >= 1))).sort(
        (a, b) => a - b
      ),
      floor: Number(cg.floor) || 2,
      meterNo: cg.meterNo,
      defaultRate: cg.defaultRate,
      isCustom: true,
    });
  });

  // Surface any group present in existing shared meter records
  (shared || []).forEach((rec) => {
    const idx = Number(rec.groupIndex);
    if (!Number.isFinite(idx) || idx < 1 || map.has(idx) || hiddenSet.has(idx)) return;
    const firstRoom = rooms.find((r) => rec.rooms.includes(r.no));
    map.set(idx, {
      id: `record-${idx}`,
      index: idx,
      label: rec.groupName || `ডাইনিং সাবমিটার ${idx}`,
      rooms: Array.from(new Set((rec.rooms || []).map(Number).filter((n) => n >= 1))).sort(
        (a, b) => a - b
      ),
      floor: firstRoom?.floor || 2,
      isCustom: true,
    });
  });

  return Array.from(map.values()).sort((a, b) => a.floor - b.floor || a.index - b.index);
}

export function getNextDiningGroupIndex(
  groups: ResolvedDiningGroup[],
  shared: JointMeterRecord[] = []
): number {
  const maxDefault = JOINT_GROUPS.reduce((m, g) => Math.max(m, g.index), 16);
  const maxCurrent = groups.reduce((m, g) => Math.max(m, g.index), maxDefault);
  const maxShared = (shared || []).reduce((m, s) => Math.max(m, Number(s.groupIndex) || 0), maxCurrent);
  return maxShared + 1;
}

export function findRoomDiningGroupIndex(
  room: Room | undefined,
  groups: ResolvedDiningGroup[]
): number | null {
  if (!room) return null;
  if (room.diningGroupIndex === null) return null;
  if (
    typeof room.diningGroupIndex === 'number' &&
    groups.some((g) => g.index === room.diningGroupIndex)
  ) {
    return room.diningGroupIndex;
  }
  const found = groups.find((g) => g.rooms.includes(Number(room.no)));
  return found ? found.index : null;
}

export function getRoomSharedElectricityForMonth(
  shared: JointMeterRecord[],
  roomNo: number,
  month: string
): { amount: number; count: number; records: JointMeterRecord[] } {
  const num = Number(roomNo);
  const records = (shared || []).filter(
    (s) => s.month === month && Array.isArray(s.rooms) && s.rooms.some((r) => Number(r) === num)
  );
  const amount = roundMoney(
    records.reduce((sum, s) => sum + (Number(s.perRoomShare) || 0), 0)
  );
  return { amount, count: records.length, records };
}

/**
 * Automatically updates `sharedElectricity`, `total`, and `due` on all existing bills
 * for the given month & affected room numbers whenever a dining sub-meter changes.
 */
export function recalculateBillsForSharedChange(
  bills: BillRecord[],
  nextShared: JointMeterRecord[],
  targetMonth: string,
  affectedRoomNos: number[]
): { nextBills: BillRecord[]; changedBills: BillRecord[] } {
  const roomSet = new Set(affectedRoomNos.map(Number));
  const changedBills: BillRecord[] = [];

  const nextBills = bills.map((bill) => {
    if (bill.month !== targetMonth || !roomSet.has(Number(bill.roomNo))) {
      return bill;
    }
    const { amount: newShared } = getRoomSharedElectricityForMonth(
      nextShared,
      bill.roomNo,
      targetMonth
    );
    const rent = roundMoney(bill.rent);
    const electricityCost = roundMoney(bill.electricityCost);
    const other = roundMoney(bill.other);
    const total = roundMoney(rent + electricityCost + newShared + other);
    const paid = roundMoney(bill.paid);
    const due = Math.max(0, roundMoney(total - paid));

    if (
      bill.sharedElectricity === newShared &&
      bill.total === total &&
      bill.due === due
    ) {
      return bill;
    }

    const updated: BillRecord = {
      ...bill,
      sharedElectricity: newShared,
      total,
      due,
    };
    changedBills.push(updated);
    return updated;
  });

  return { nextBills, changedBills };
}

/**
 * Upserts or updates the target month's BillRecord when a room's own meter reading,
 * unit rate, rent, or waste bill is edited directly from RoomManager / QuickRoomEditModal.
 */
export function syncBillForRoomEdit(
  bills: BillRecord[],
  room: Room,
  shared: JointMeterRecord[],
  targetMonth: string,
  readingPatch?: {
    prev?: number;
    now?: number;
    wasteBill?: number;
    createIfMissing?: boolean;
  }
): { nextBills: BillRecord[]; updatedBill: BillRecord | null } {
  const existingIdx = bills.findIndex(
    (b) => (b.roomId === room.id || Number(b.roomNo) === Number(room.no)) && b.month === targetMonth
  );
  const existing = existingIdx >= 0 ? bills[existingIdx] : null;
  const shouldCreate = Boolean(!existing && readingPatch?.createIfMissing);

  if (!existing && !shouldCreate) {
    return { nextBills: bills, updatedBill: null };
  }

  const prev =
    readingPatch?.prev !== undefined
      ? roundMoney(readingPatch.prev)
      : existing
      ? roundMoney(existing.prev)
      : roundMoney(room.defaultPrevReading ?? 0);
  const now =
    readingPatch?.now !== undefined
      ? roundMoney(readingPatch.now)
      : existing
      ? roundMoney(existing.now)
      : roundMoney(room.defaultCurrReading ?? prev);
  const units = Math.max(0, roundMoney(now - prev));
  const rate = roundMoney(room.rate);
  const electricityCost = roundMoney(units * rate);
  const rent = roundMoney(room.rent);
  const other =
    readingPatch?.wasteBill !== undefined
      ? roundMoney(readingPatch.wasteBill)
      : existing
      ? roundMoney(existing.other)
      : roundMoney(room.defaultWasteBill ?? 0);
  const { amount: sharedElectricity } = getRoomSharedElectricityForMonth(
    shared,
    room.no,
    targetMonth
  );
  const total = roundMoney(rent + electricityCost + sharedElectricity + other);
  const paid = existing ? roundMoney(existing.paid) : 0;
  const due = Math.max(0, roundMoney(total - paid));

  const updatedBill: BillRecord = existing
    ? {
        ...existing,
        floor: room.floor,
        tenantName: room.name || existing.tenantName,
        tenantPhone: room.phone || existing.tenantPhone,
        prev,
        now,
        units,
        rate,
        electricityCost,
        rent,
        sharedElectricity,
        other,
        total,
        due,
      }
    : {
        id: `bill-${targetMonth}-room-${room.no}-${Date.now()}`,
        roomId: room.id,
        roomNo: room.no,
        floor: room.floor,
        tenantName: room.name || '',
        tenantPhone: room.phone || '',
        month: targetMonth,
        prev,
        now,
        units,
        rate,
        electricityCost,
        rent,
        sharedElectricity,
        other,
        note: '',
        total,
        paid: 0,
        due: total,
        createdAt: new Date().toISOString(),
      };

  const nextBills = existing
    ? bills.map((b, idx) => (idx === existingIdx ? updatedBill : b))
    : [updatedBill, ...bills];

  return { nextBills, updatedBill };
}

/**
 * Helper to assign/unassign a room inside customDiningGroups cleanly without touching defaults
 * destructively (overrides only the touched group index).
 */
export function buildUpdatedCustomDiningGroups(
  settings: BuildingSettings,
  shared: JointMeterRecord[],
  rooms: Room[],
  targetGroupIndex: number | null,
  roomNo: number,
  newGroupPayload?: {
    label: string;
    floor: number;
    rooms: number[];
    meterNo?: string;
    defaultRate?: number;
  }
): { customDiningGroups: CustomDiningGroup[]; assignedIndex: number | null } {
  const existingResolved = resolveAllDiningGroups(settings, shared, rooms);
  const customMap = new Map<number, CustomDiningGroup>();
  (settings.customDiningGroups || []).forEach((cg) => customMap.set(Number(cg.index), { ...cg }));

  // Remove roomNo from any custom group if moving to another group or none
  existingResolved.forEach((g) => {
    if (g.index !== targetGroupIndex && g.rooms.includes(roomNo)) {
      const filteredRooms = g.rooms.filter((n) => n !== roomNo);
      customMap.set(g.index, {
        id: g.id,
        index: g.index,
        label: g.label,
        rooms: filteredRooms,
        floor: g.floor,
        meterNo: g.meterNo,
        defaultRate: g.defaultRate,
      });
    }
  });

  if (newGroupPayload && newGroupPayload.label.trim()) {
    const nextIdx = getNextDiningGroupIndex(existingResolved, shared);
    const mergedRooms = Array.from(
      new Set([roomNo, ...(newGroupPayload.rooms || []).map(Number).filter((n) => n >= 1)])
    ).sort((a, b) => a - b);
    customMap.set(nextIdx, {
      id: `custom-${nextIdx}-${Date.now()}`,
      index: nextIdx,
      label: newGroupPayload.label.trim(),
      rooms: mergedRooms,
      floor: Number(newGroupPayload.floor) || 2,
      meterNo: newGroupPayload.meterNo?.trim() || undefined,
      defaultRate:
        newGroupPayload.defaultRate !== undefined
          ? roundMoney(newGroupPayload.defaultRate)
          : undefined,
    });
    return {
      customDiningGroups: Array.from(customMap.values()).sort((a, b) => a.index - b.index),
      assignedIndex: nextIdx,
    };
  }

  if (targetGroupIndex !== null && targetGroupIndex >= 1) {
    const target = existingResolved.find((g) => g.index === targetGroupIndex);
    if (target) {
      const mergedRooms = Array.from(new Set([...target.rooms, roomNo])).sort((a, b) => a - b);
      customMap.set(target.index, {
        id: target.id,
        index: target.index,
        label: target.label,
        rooms: mergedRooms,
        floor: target.floor,
        meterNo: target.meterNo,
        defaultRate: target.defaultRate,
      });
      return {
        customDiningGroups: Array.from(customMap.values()).sort((a, b) => a.index - b.index),
        assignedIndex: target.index,
      };
    }
  }

  return {
    customDiningGroups: Array.from(customMap.values()).sort((a, b) => a.index - b.index),
    assignedIndex: null,
  };
}
