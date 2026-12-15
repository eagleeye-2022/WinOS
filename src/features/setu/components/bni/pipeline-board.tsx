"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowUp,
  BadgeCheck,
  BellRing,
  CalendarCheck2,
  CalendarClock,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  CircleX,
  FileCheck2,
  FileText,
  GripVertical,
  Handshake,
  LayoutGrid,
  Lightbulb,
  ListTodo,
  PauseCircle,
  Phone,
  Plus,
  Signature,
  UserRoundSearch,
  UsersRound,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { ROUTES } from "@/constants/routes";
import { usePageViewState, useUrlState } from "@/lib/navigation/use-url-state";
import { LOSS_REASONS } from "../../constants";
import {
  BNI_STAGES,
  BNI_STAGE_BY_ID,
  BNI_STAGE_IDS,
  NOTE_TODO,
  bniStageOf,
  checkStageGate,
  isOpportunity,
  isPipelineRecord,
  prospectSources,
  tagsOf,
  type BniOrigin,
  type BniStage,
  type StageGateCheck,
} from "../../bni";
import { useBni } from "../../bni-client";
import { daysSince, followUps, isOpen, matchesText, openDealTasks, staleDeals } from "../../insights";
import { useSetuStore } from "../../provider";
import type { Deal } from "../../types";
import { formatDate, formatDateTime, formatInr, isoDate, parseInr, phoneDigits } from "../../utils";
import { SetuDrawer } from "../setu-drawer";
import { FilterDropdown, SetuButton, attempt } from "../setu-ui";
import { ProspectDialog, type ProspectPreset } from "./bni-forms";
import { ChipPill, ClearFilters, FilterPanel, PanelSearch, SetuShell } from "./setu-shell";

type OriginFilter = "all" | "BOT" | "121" | "DIRECT";
const ORIGIN_VALUES: OriginFilter[] = ["all", "BOT", "121", "DIRECT"];
const ORIGIN_LABEL: Record<OriginFilter, string> = { all: "All Sources", BOT: "WhatsApp Bot", "121": "From 121s", DIRECT: "Direct" };

/** Column icon for each of the 12 stages. */
const STAGE_ICON: Record<BniStage, React.ElementType> = {
  PROSPECT: UserRoundSearch,
  DISCOVERY: CalendarDays,
  ESTIMATION: FileText,
  ESTIMATE_SENT: FileCheck2,
  CLIENT_MEET_1: UsersRound,
  CLIENT_MEET_2: CalendarCheck2,
  NEGOTIATION: Handshake,
  AGREEMENT: Signature,
  WON: BadgeCheck,
  ON_HOLD: PauseCircle,
  LOST: CircleX,
  OPPORTUNITY: Lightbulb,
};

/** Column header tiles are neutral; only the two outcomes carry colour. */
const NEUTRAL_TILE = "bg-[var(--setu-card)] text-[var(--setu-text-2)]";
const OUTCOME_TILE: Partial<Record<BniStage, string>> = {
  WON: "bg-green-50 text-green-600 dark:bg-green-500/15 dark:text-green-400",
  LOST: "bg-red-50 text-red-600 dark:bg-red-500/15 dark:text-red-400",
};

/** Setu → Sales Pipeline: the BNI prospects board, 12 stages; drag a card (or use its menu) to move it. */
export function PipelineBoard() {
  const router = useRouter();
  const deals = useSetuStore((s) => s.deals);
  const notes = useSetuStore((s) => s.notes);
  const proposals = useSetuStore((s) => s.proposals);
  const me = useSetuStore((s) => s.me);
  const team = useSetuStore((s) => s.team);
  const bni = useBni();
  const [q, setQ] = useUrlState("q", "");
  // "all" = everyone, "me" = mine, else a user id.
  const [ownerParam, setOwner] = useUrlState("owner", "all");
  const ownerOptions = useMemo(
    () => [
      { value: "all", label: "All owners" },
      { value: "me", label: "Mine" },
      ...team.filter((t) => t.id !== me.id && deals.some((d) => d.ownerId === t.id)).map((t) => ({ value: t.id, label: t.name })),
    ],
    [team, me.id, deals]
  );
  const owner = ownerOptions.some((o) => o.value === ownerParam) ? ownerParam : "all";
  const ownerId = owner === "all" ? "" : owner === "me" ? me.id : owner;
  const [origin, setOrigin] = useUrlState<OriginFilter>("source", "all", { allowed: ORIGIN_VALUES });
  const [stageFilter, setStageFilter] = useUrlState<BniStage | "">("stage", "", { allowed: BNI_STAGE_IDS });
  const [create, setCreate] = usePageViewState<ProspectPreset | null>("Pipeline:create", null);
  const [alertsOpen, setAlertsOpen] = usePageViewState("Pipeline:alerts", false);
  const [gatePrompt, setGatePrompt] = useState<{ deal: Deal; target: BniStage; gate: StageGateCheck } | null>(null);
  const [dragOver, setDragOver] = useState<BniStage | null>(null);

  const today = isoDate(new Date());
  const sources = useMemo(() => prospectSources(deals, notes), [deals, notes]);
  const dueFollowUps = useMemo(() => followUps(deals.filter(isPipelineRecord), today, 7), [deals, today]);
  const staleList = useMemo(() => staleDeals(deals, today, 7), [deals, today]);
  const taskList = useMemo(() => openDealTasks(deals, notes, today), [deals, notes, today]);
  const openTasksByDeal = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of taskList) m.set(t.deal.id, (m.get(t.deal.id) ?? 0) + 1);
    return m;
  }, [taskList]);
  const alertCount = dueFollowUps.length + staleList.length + taskList.length;

  const records = useMemo(
    () =>
      deals.filter(
        (d) =>
          isPipelineRecord(d) &&
          (!ownerId || d.ownerId === ownerId) &&
          (origin === "all" || (!isOpportunity(d) && (origin === "121" ? tagsOf(d).origin === "121" || sources.has(d.id) : tagsOf(d).origin === origin))) &&
          matchesText(q, d.contactName, d.company, d.source, d.phone, d.title, d.remark, d.leadCode)
      ),
    [deals, origin, q, sources, ownerId]
  );
  const byStage = useMemo(() => {
    const map = new Map<BniStage, Deal[]>(BNI_STAGES.map((s) => [s.id, []]));
    for (const d of records) map.get(bniStageOf(d))?.push(d);
    return map;
  }, [records]);
  const columns = stageFilter ? BNI_STAGES.filter((s) => s.id === stageFilter) : BNI_STAGES;

  const move = (id: string, stage: BniStage) => {
    const d = deals.find((x) => x.id === id);
    if (!d || bniStageOf(d) === stage) return;
    const gate = checkStageGate(d, stage, proposals);
    if (!gate.ok) {
      setGatePrompt({ deal: d, target: stage, gate });
      return;
    }
    void attempt(bni.setStage(id, stage), `${d.contactName} → ${BNI_STAGE_BY_ID[stage].label}`);
  };
  const filtered = Boolean(q) || origin !== "all" || Boolean(stageFilter) || owner !== "all";

  return (
    <SetuShell
      tab="pipeline"
      title="Sales Pipeline"
      actions={
        <>
          <SetuButton variant="muted" onClick={() => setAlertsOpen(true)}>
            <BellRing size={15} className={alertCount > 0 ? "text-amber-600 dark:text-amber-400" : undefined} />
            Follow-ups & Alerts
            {alertCount > 0 && (
              <span className="ml-0.5 rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-amber-700 dark:text-amber-300">
                {alertCount}
              </span>
            )}
          </SetuButton>
          <SetuButton variant="solid" onClick={() => setCreate({ stage: "PROSPECT" })}>
            <Plus /> Add Prospect
          </SetuButton>
        </>
      }
    >
      <FilterPanel
        chips={
          <>
            <ChipPill active={!stageFilter} onClick={() => setStageFilter("")} icon={LayoutGrid} label="All" count={records.length} />
            {BNI_STAGES.map((s) => (
              <ChipPill
                key={s.id}
                active={stageFilter === s.id}
                onClick={() => setStageFilter((cur) => (cur === s.id ? "" : s.id))}
                icon={STAGE_ICON[s.id]}
                label={s.label}
                count={byStage.get(s.id)?.length ?? 0}
              />
            ))}
          </>
        }
      >
        <PanelSearch value={q} onChange={setQ} placeholder="Search prospects by name, business, connector, phone, code…" />
        <FilterDropdown label="Source" value={origin} onChange={(v) => setOrigin(v as OriginFilter)} options={ORIGIN_VALUES.map((v) => ({ value: v, label: ORIGIN_LABEL[v] }))} className="h-10" />
        <FilterDropdown label="Owner" value={owner} onChange={setOwner} options={ownerOptions} className="h-10" />
        <ClearFilters
          show={filtered}
          onClick={() => {
            setQ("");
            setOrigin("all");
            setStageFilter("");
            setOwner("all");
          }}
        />
      </FilterPanel>

      <div className="setu-scroll-x -mx-4 overflow-x-auto px-4 pb-4 sm:-mx-6 sm:px-6" data-scroll-key="setu-pipeline-board">
        <div className="flex min-w-max items-start gap-4" onDragEnd={() => setDragOver(null)}>
          {columns.map((stage) => {
            const cards = byStage.get(stage.id) ?? [];
            const Icon = STAGE_ICON[stage.id];
            return (
              <section
                key={stage.id}
                aria-label={stage.label}
                onDragOver={(e) => {
                  e.preventDefault();
                  if (dragOver !== stage.id) setDragOver(stage.id);
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOver((s) => (s === stage.id ? null : s));
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOver(null);
                  move(e.dataTransfer.getData("text/setu-deal-id"), stage.id);
                }}
                className={cn(
                  "setu-well flex w-[300px] shrink-0 flex-col transition-[border-color,box-shadow]",
                  dragOver === stage.id && "border-[var(--setu-accent)] shadow-[0_0_0_2px_var(--setu-accent-ring)]"
                )}
              >
                <header className="flex items-center gap-2 px-3 py-3">
                  <span className={cn("flex h-7 w-7 shrink-0 items-center justify-center rounded-lg", OUTCOME_TILE[stage.id] ?? NEUTRAL_TILE)}>
                    <Icon size={14} />
                  </span>
                  <h3 className="min-w-0 truncate text-sm font-medium">{stage.label}</h3>
                  <span className="setu-text-3 text-xs tabular-nums">{cards.length}</span>
                  <button
                    type="button"
                    onClick={() => setCreate({ stage: stage.id })}
                    aria-label={`Add to ${stage.label}`}
                    className="setu-text-2 ml-auto flex h-6 w-6 items-center justify-center rounded-md hover:bg-[var(--setu-card)] hover:text-[var(--setu-text)]"
                  >
                    <Plus size={15} />
                  </button>
                </header>
                <div className="flex min-h-32 flex-col gap-3 px-3 pb-3">
                  {cards.length === 0 ? (
                    <div
                      className={cn(
                        "flex min-h-24 flex-1 flex-col items-center justify-center gap-1 rounded-lg border border-dashed p-4 text-center text-xs text-[var(--setu-text-3)]",
                        dragOver === stage.id ? "border-[var(--setu-accent)] text-[var(--setu-accent)]" : "border-[var(--setu-line-strong)]"
                      )}
                    >
                      {dragOver === stage.id ? (
                        "Drop here"
                      ) : (
                        <>
                          <span>No prospects here</span>
                          <button type="button" onClick={() => setCreate({ stage: stage.id })} className="font-medium text-[var(--setu-accent)] hover:underline">
                            + Add one
                          </button>
                        </>
                      )}
                    </div>
                  ) : (
                    cards.map((d) => (
                      <ProspectCard
                        key={d.id}
                        deal={d}
                        stage={stage.id}
                        today={today}
                        taskCount={openTasksByDeal.get(d.id) ?? 0}
                        fromMember={sources.get(d.id)}
                        onMove={(s) => move(d.id, s)}
                      />
                    ))
                  )}
                </div>
              </section>
            );
          })}
        </div>
      </div>

      <ProspectDialog open={create !== null} onClose={() => setCreate(null)} preset={create ?? undefined} />
      <StageGateDialog
        prompt={gatePrompt}
        onClose={() => setGatePrompt(null)}
        onOpenTab={(dealId, tab) => {
          setGatePrompt(null);
          router.push(`${ROUTES.setuDeal(dealId)}?tab=${tab}`);
        }}
        onConfirm={async (dealId, target, gatePatch) => {
          const d = deals.find((x) => x.id === dealId);
          setGatePrompt(null);
          await attempt(bni.setStage(dealId, target, gatePatch), `${d?.contactName ?? "Deal"} → ${BNI_STAGE_BY_ID[target].label}`);
        }}
      />
      <FollowUpsAlertsDrawer
        open={alertsOpen}
        onClose={() => setAlertsOpen(false)}
        today={today}
        dueFollowUps={dueFollowUps}
        staleList={staleList}
        taskList={taskList}
        onToggleTask={(noteId) => void attempt(bni.toggleTodo(noteId), "Task updated")}
        onSnoozeDue={(dealId, nextDate) => void attempt(bni.setDueDate(dealId, nextDate), "Follow-up rescheduled")}
        onOpenDeal={(dealId) => {
          setAlertsOpen(false);
          router.push(ROUTES.setuDeal(dealId));
        }}
      />
    </SetuShell>
  );
}

const ORIGIN_TEXT: Record<BniOrigin, string> = { BOT: "Via WhatsApp Bot", "121": "From a 121", DIRECT: "" };

function ProspectCard({
  deal,
  stage,
  today,
  taskCount,
  fromMember,
  onMove,
}: {
  deal: Deal;
  stage: BniStage;
  today: string;
  taskCount: number;
  fromMember?: Deal;
  onMove: (s: BniStage) => void;
}) {
  const router = useRouter();
  const opp = isOpportunity(deal);
  const origin = fromMember ? `From 121 ${fromMember.contactName.split(" ")[0]}` : ORIGIN_TEXT[tagsOf(deal).origin];
  const business = deal.company !== deal.contactName ? deal.company : opp ? "Opportunity" : "Prospect";
  const open = () => router.push(ROUTES.setuDeal(deal.id));
  const openRecord = isOpen(deal);
  const idleDays = openRecord ? daysSince(deal.updatedAt, today) : 0;
  const overdue = Boolean(openRecord && deal.dueDate && deal.dueDate < today);
  const dueSoon = Boolean(openRecord && deal.dueDate && !overdue && deal.dueDate >= today);

  return (
    <article
      role="link"
      tabIndex={0}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData("text/setu-deal-id", deal.id);
        e.dataTransfer.effectAllowed = "move";
      }}
      onClick={open}
      onKeyDown={(e) => e.key === "Enter" && open()}
      className="setu-card group relative cursor-grab p-4 transition-colors hover:border-[var(--setu-line-strong)] active:cursor-grabbing focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--setu-accent-ring)]"
    >
      <div className="absolute right-2 top-2 flex items-center">
        <StageMenu current={stage} onChange={onMove} />
        <GripVertical size={14} className="setu-text-3 opacity-50 group-hover:opacity-100" aria-hidden />
      </div>

      <h4 className="pr-12 text-sm font-semibold leading-snug group-hover:text-[var(--setu-accent)]">{deal.contactName}</h4>
      <p className="setu-text-2 mt-0.5 truncate text-xs">
        {business} • {deal.leadCode}
      </p>

      <div className="mt-3 space-y-2">
        {(stage === "WON" || stage === "LOST") && deal.value !== undefined ? (
          <div
            className={cn(
              "flex items-center justify-between rounded-lg px-3 py-2",
              stage === "WON" ? "bg-green-50 text-green-800 dark:bg-green-500/10 dark:text-green-300" : "bg-red-50 text-red-800 dark:bg-red-500/10 dark:text-red-300"
            )}
          >
            <span className="text-xs font-medium">{stage === "WON" ? "Closed deal" : "Deal value"}</span>
            <span className="text-sm font-semibold tabular-nums">{formatInr(deal.value)}</span>
          </div>
        ) : (
          !opp &&
          deal.phone && (
            <a
              href={`tel:+${phoneDigits(deal.phone)}`}
              onClick={(e) => e.stopPropagation()}
              className="flex items-center gap-2 rounded-lg bg-[var(--setu-accent-soft)] px-3 py-2 text-xs font-medium text-[var(--setu-accent)] hover:brightness-95"
            >
              <Phone size={13} /> {deal.phone}
            </a>
          )
        )}
        {(deal.remark || deal.source || deal.title) && (
          <p className="rounded-lg border-l-[3px] border-[var(--setu-accent)] bg-[var(--setu-well)] px-3 py-2 text-xs leading-snug text-[var(--setu-text)]">
            {deal.remark ? (
              <>
                <span className="font-medium">Note:</span> {deal.remark}
              </>
            ) : (
              [deal.source ? `Co ${deal.source}` : "", deal.title].filter(Boolean).join(" · ")
            )}
          </p>
        )}
      </div>

      {(overdue || dueSoon || idleDays >= 7 || taskCount > 0) && (
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          {overdue && deal.dueDate && (
            <span className="inline-flex items-center gap-1 rounded-md bg-red-50 px-2 py-0.5 text-[10px] font-semibold text-red-700 dark:bg-red-500/15 dark:text-red-300">
              <CalendarClock size={11} /> Overdue · {formatDate(deal.dueDate)}
            </span>
          )}
          {dueSoon && deal.dueDate && (
            <span className="inline-flex items-center gap-1 rounded-md bg-[var(--setu-well)] px-2 py-0.5 text-[10px] font-medium text-[var(--setu-text-2)]">
              <CalendarClock size={11} /> Due {formatDate(deal.dueDate)}
            </span>
          )}
          {idleDays >= 7 && (
            <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-700 dark:bg-amber-500/15 dark:text-amber-300">
              <AlertTriangle size={11} /> Stale · {idleDays}d
            </span>
          )}
          {taskCount > 0 && (
            <span className="inline-flex items-center gap-1 rounded-md bg-[var(--setu-accent-soft)] px-2 py-0.5 text-[10px] font-medium text-[var(--setu-accent)]">
              <ListTodo size={11} /> {taskCount} task{taskCount === 1 ? "" : "s"}
            </span>
          )}
        </div>
      )}

      <div className="mt-3 flex items-center justify-between gap-2 text-[11px]">
        {origin ? (
          <span className="inline-flex items-center gap-1 font-medium text-[var(--setu-accent)]">
            <ArrowUp size={11} /> {origin}
          </span>
        ) : (
          <span />
        )}
        <span className="setu-text-3 tabular-nums">Updated {formatDateTime(deal.updatedAt)}</span>
      </div>
    </article>
  );
}

/** Same move as a drag. Events are stopped so the card doesn't open. */
function StageMenu({ current, onChange }: { current: BniStage; onChange: (s: BniStage) => void }) {
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  return (
    <div onClick={stop} onKeyDown={stop} onPointerDown={stop} onDragStart={(e) => e.preventDefault()} draggable={false}>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" aria-label="Move to stage" className="setu-text-3 flex h-6 w-6 items-center justify-center rounded-md hover:bg-[var(--setu-well)] hover:text-[var(--setu-accent)]">
            <ChevronDown size={13} />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-44" onClick={stop}>
          <DropdownMenuLabel className="text-[11px]">Move to stage</DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuRadioGroup value={current} onValueChange={(v) => onChange(v as BniStage)}>
            {BNI_STAGES.map((s) => (
              <DropdownMenuRadioItem key={s.id} value={s.id} className="text-xs">
                <span className={cn("mr-2 h-1.5 w-1.5 shrink-0 rounded-full", s.dot)} />
                {s.label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

/** Zoho-style Blueprint prompt when a stage transition requires missing commercial data. */
function StageGateDialog({
  prompt,
  onClose,
  onOpenTab,
  onConfirm,
}: {
  prompt: { deal: Deal; target: BniStage; gate: StageGateCheck } | null;
  onClose: () => void;
  onOpenTab: (dealId: string, tab: string) => void;
  onConfirm: (dealId: string, target: BniStage, gate: { value?: number; remark?: string; dueDate?: string }) => Promise<void>;
}) {
  const [quote, setQuote] = useState("");
  const [reason, setReason] = useState<string>(LOSS_REASONS[0]);
  const [remark, setRemark] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const stageLabel = prompt ? BNI_STAGE_BY_ID[prompt.target].label : "";

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prompt) return;
    const patch: { value?: number; remark?: string; dueDate?: string } = {};
    if (prompt.gate.needValue) {
      const n = parseInr(quote);
      if (!Number.isFinite(n) || n <= 0) {
        setError("Enter a valid commercial value (₹) greater than 0.");
        return;
      }
      patch.value = n;
    }
    if (prompt.gate.needRemark) {
      const text = remark.trim() || reason;
      if (!text) {
        setError("Select or enter a loss reason.");
        return;
      }
      patch.remark = remark.trim() ? `${reason}: ${remark.trim()}` : reason;
    }
    if (dueDate) patch.dueDate = dueDate;
    setError("");
    setBusy(true);
    await onConfirm(prompt.deal.id, prompt.target, patch);
    setBusy(false);
    setQuote("");
    setRemark("");
    setDueDate("");
  };

  return (
    <SetuDrawer
      open={Boolean(prompt)}
      onClose={() => {
        setError("");
        onClose();
      }}
      title={prompt ? `Stage Gate: ${stageLabel}` : "Stage Gate"}
      description={prompt ? `${prompt.deal.contactName} · ${prompt.deal.company}` : undefined}
      width="max-w-md"
    >
      {prompt && (
        <form onSubmit={submit} className="space-y-4 p-6">
          <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-3.5 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
            <ul className="list-disc space-y-1 pl-4">
              {prompt.gate.missing.map((m) => (
                <li key={m}>{m}</li>
              ))}
            </ul>
          </div>

          {prompt.gate.needValue && (
            <label className="block space-y-1.5">
              <span className="block text-xs font-semibold">
                Commercial Value (₹) <span className="text-red-500">*</span>
              </span>
              <div className="relative">
                <span className="setu-text-3 absolute left-3 top-1/2 -translate-y-1/2 text-sm">₹</span>
                <Input
                  autoFocus
                  inputMode="numeric"
                  value={quote}
                  onChange={(e) => setQuote(e.target.value)}
                  placeholder="e.g. 1,50,000"
                  className="setu-input h-9 pl-7 font-semibold"
                />
              </div>
            </label>
          )}

          {prompt.gate.needRemark && (
            <div className="space-y-3">
              <label className="block space-y-1.5">
                <span className="block text-xs font-semibold">
                  Primary Loss Reason <span className="text-red-500">*</span>
                </span>
                <select
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  className="setu-input h-9 w-full rounded-md border border-border bg-background px-3 text-sm"
                >
                  {LOSS_REASONS.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block space-y-1.5">
                <span className="block text-xs font-semibold">Additional Remark (optional)</span>
                <Input
                  value={remark}
                  onChange={(e) => setRemark(e.target.value)}
                  placeholder="Competitor name, budget note…"
                  className="setu-input h-9"
                />
              </label>
            </div>
          )}

          <label className="block space-y-1.5">
            <span className="block text-xs font-semibold">Next Follow-up Date (optional)</span>
            <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className="setu-input h-9" />
          </label>

          {error && <p className="text-xs text-red-500">{error}</p>}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--setu-line)] pt-4">
            {prompt.gate.tab ? (
              <SetuButton type="button" size="sm" onClick={() => onOpenTab(prompt.deal.id, prompt.gate.tab!)}>
                Open {prompt.gate.tab === "proposals" ? "Proposals" : prompt.gate.tab === "closed-won" ? "Closed Won" : "Closed Lost"} Tab
              </SetuButton>
            ) : (
              <span />
            )}
            <div className="flex items-center gap-2">
              <SetuButton type="button" size="sm" onClick={onClose}>
                Cancel
              </SetuButton>
              <SetuButton type="submit" variant="primary" size="sm" disabled={busy}>
                Save & Move to {stageLabel}
              </SetuButton>
            </div>
          </div>
        </form>
      )}
    </SetuDrawer>
  );
}

function addDaysIso(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Right-side drawer listing overdue/upcoming follow-ups, stale deals (7+ days idle), and open tasks. */
function FollowUpsAlertsDrawer({
  open,
  onClose,
  today,
  dueFollowUps,
  staleList,
  taskList,
  onToggleTask,
  onSnoozeDue,
  onOpenDeal,
}: {
  open: boolean;
  onClose: () => void;
  today: string;
  dueFollowUps: { deal: Deal; overdue: boolean }[];
  staleList: { deal: Deal; idleDays: number }[];
  taskList: ReturnType<typeof openDealTasks>;
  onToggleTask: (noteId: string) => void;
  onSnoozeDue: (dealId: string, nextDate: string) => void;
  onOpenDeal: (dealId: string) => void;
}) {
  const total = dueFollowUps.length + staleList.length + taskList.length;
  const snooze3d = addDaysIso(today, 3);

  return (
    <SetuDrawer
      open={open}
      onClose={onClose}
      title="Follow-ups & Alerts"
      description="Overdue follow-ups, stale deals (7+ days without updates), and open prospect tasks."
      badge={
        total > 0 ? (
          <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-xs font-semibold tabular-nums text-amber-700 dark:text-amber-300">
            {total} active
          </span>
        ) : undefined
      }
      width="max-w-lg"
    >
      {total === 0 ? (
        <div className="flex flex-col items-center justify-center gap-2 p-6 py-16 text-center">
          <CheckCircle2 size={28} className="text-green-600" />
          <p className="text-sm font-semibold">All caught up!</p>
          <p className="setu-text-2 max-w-xs text-xs">No overdue follow-ups, stale deals, or pending prospect tasks right now.</p>
        </div>
      ) : (
        <div className="space-y-6 p-6">
          {dueFollowUps.length > 0 && (
            <section className="space-y-2.5">
              <h4 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                <CalendarClock size={13} /> Follow-ups Due ({dueFollowUps.length})
              </h4>
              <div className="space-y-2">
                {dueFollowUps.map(({ deal, overdue }) => (
                  <div key={deal.id} className="setu-card flex items-center justify-between gap-3 p-3">
                    <button type="button" onClick={() => onOpenDeal(deal.id)} className="min-w-0 flex-1 text-left">
                      <p className="truncate text-sm font-semibold hover:text-[var(--setu-accent)]">{deal.contactName}</p>
                      <p className="setu-text-2 truncate text-xs">
                        {deal.company} ·{" "}
                        <span className={overdue ? "font-semibold text-red-600 dark:text-red-400" : undefined}>
                          {overdue ? "Overdue" : "Due"} {deal.dueDate ? formatDate(deal.dueDate) : ""}
                        </span>
                      </p>
                    </button>
                    <SetuButton size="sm" onClick={() => onSnoozeDue(deal.id, snooze3d)} title="Reschedule +3 days">
                      +3d
                    </SetuButton>
                  </div>
                ))}
              </div>
            </section>
          )}

          {taskList.length > 0 && (
            <section className="space-y-2.5">
              <h4 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                <ListTodo size={13} /> Open Prospect Tasks ({taskList.length})
              </h4>
              <div className="space-y-2">
                {taskList.map((t) => (
                  <div key={t.note.id} className="setu-card flex items-start gap-3 p-3">
                    <Checkbox
                      checked={t.note.title !== NOTE_TODO}
                      onCheckedChange={() => onToggleTask(t.note.id)}
                      className="mt-0.5"
                      aria-label={`Complete task ${t.text}`}
                    />
                    <button type="button" onClick={() => onOpenDeal(t.deal.id)} className="min-w-0 flex-1 text-left">
                      <p className="text-sm font-medium leading-snug">{t.text}</p>
                      <p className="setu-text-2 mt-0.5 truncate text-xs">
                        {t.deal.contactName} ({t.deal.company})
                        {t.dueDate && (
                          <span className={cn("ml-1.5", t.overdue && "font-semibold text-red-600 dark:text-red-400")}>
                            · {t.overdue ? "Overdue" : "Due"} {formatDate(t.dueDate)}
                          </span>
                        )}
                      </p>
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}

          {staleList.length > 0 && (
            <section className="space-y-2.5">
              <h4 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                <AlertTriangle size={13} className="text-amber-600" /> Stale Deals — 7+ Days Idle ({staleList.length})
              </h4>
              <div className="space-y-2">
                {staleList.map(({ deal, idleDays }) => (
                  <div key={deal.id} className="setu-card flex items-center justify-between gap-3 p-3">
                    <button type="button" onClick={() => onOpenDeal(deal.id)} className="min-w-0 flex-1 text-left">
                      <p className="truncate text-sm font-semibold hover:text-[var(--setu-accent)]">{deal.contactName}</p>
                      <p className="setu-text-2 truncate text-xs">
                        {deal.company} · {BNI_STAGE_BY_ID[bniStageOf(deal)].label} ·{" "}
                        <span className="font-semibold text-amber-700 dark:text-amber-300">{idleDays}d idle</span>
                      </p>
                    </button>
                    <SetuButton size="sm" onClick={() => onSnoozeDue(deal.id, today)}>
                      Follow up today
                    </SetuButton>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </SetuDrawer>
  );
}
