"use client";

import React, { useState } from "react";
import {
  X,
  Info,
  Calendar,
  Lock,
  ChevronDown,
  ChevronUp,
  Bold,
  Italic,
  Underline,
  Strikethrough,
  List,
  ListOrdered,
  Outdent,
  Indent,
  Sparkles,
  Sun,
  Moon,
  Maximize2,
  Search,
  Loader2,
  Check,
  AlignLeft,
} from "lucide-react";
import { TimeLogEntry, Project } from "@/features/projects/types";
import { SearchableSelect } from "@/components/shared/searchable-select";
import {
  createTimeLogAction,
  updateTimeLogAction,
  getProjectsAction,
  getTasksAction,
  getCurrentUserContextAction,
} from "../../actions/ledger-actions";
import {
  parseDurationMinutes,
  formatDurationDisplay,
  formatTimePeriodRange,
  calculateMinutesFromTimeRange,
  formatTime12h,
  MAX_LOG_MINUTES,
  MAX_LOG_DURATION_ERROR,
  SAME_DAY_LOG_ERROR,
  NOTES_REQUIRED_ERROR,
} from "@/features/projects/utils/time-helpers";
import { usePageViewState, usePageDraft, useClearPageDraft, useHadPageDraftOnMount } from "@/lib/navigation/use-url-state";

interface NewTimeLogModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialProject?: string;
  initialTaskCode?: string;
  initialDate?: string;
  editingLog?: TimeLogEntry | null;
  projectId?: string;
  projectName?: string;
  assignedUsers?: string[];
  onLogAdded?: (newLog: TimeLogEntry) => void;
  onLogUpdated?: (updatedLog: TimeLogEntry) => void;
}

/** Project / task pickers: the "none" row + 5 items are visible, the rest of the list scrolls. */
const PICKER_VISIBLE_ROWS = 6;
const PICKER_TRIGGER_CLASS =
  "w-full justify-between rounded-md border border-input bg-background px-3.5 py-2 text-xs text-foreground hover:border-primary focus:border-primary focus:ring-1 focus:ring-primary";
/** Dropdown as wide as the field it opens from. */
const PICKER_CONTENT_CLASS = "w-[var(--radix-popover-trigger-width)]";

const FALLBACK_TASK_OPTIONS = [
  { code: "WI1-T11", title: "V1 Keyword Research & Figma Layout" },
  { code: "WI1-T12", title: "Competitor UI & Component Audit" },
  { code: "WI1-T13", title: "Stakeholder Design Interviews" },
  { code: "EC2-T33", title: "Database Schema Optimization" },
  { code: "EC2-T34", title: "SEO Technical Audit & Meta Tags" },
  { code: "EC2-T35", title: "QA Automated Cypress Tests" },
];

/** Today as dd/mm/yyyy (the form's date format). */
function todayDdMmYyyy(): string {
  const today = new Date();
  const dd = String(today.getDate()).padStart(2, "0");
  const mm = String(today.getMonth() + 1).padStart(2, "0");
  return `${dd}/${mm}/${today.getFullYear()}`;
}

export function NewTimeLogModal({
  isOpen,
  onClose,
  initialProject = "",
  initialTaskCode = "",
  initialDate = "",
  editingLog,
  projectId,
  projectName,
  onLogAdded,
  onLogUpdated,
}: NewTimeLogModalProps) {
  // When opened from inside a project, the log always belongs to that project — no picker.
  const isProjectLocked = Boolean(projectId && projectName);

  // State
  // What's typed is kept as a draft (survives leaving the page and a refresh) until it's saved or the
  // form is closed.
  const draft = `time-log:${editingLog?.id ?? `new:${projectId ?? "all"}`}`;
  const clearDraft = useClearPageDraft(draft);
  const close = () => {
    clearDraft();
    onClose();
  };
  const [selectedProject, setSelectedProject] = usePageDraft(draft, "selectedProject", 
    projectName || initialProject || ""
  );
  const [realProjects, setRealProjects] = useState<Project[]>([]);

  React.useEffect(() => {
    if (!isOpen || isProjectLocked) return;
    getProjectsAction()
      .then(setRealProjects)
      .catch((err) => console.error("Failed to load projects:", err));
  }, [isOpen, isProjectLocked]);

  // Tasks State
  const [projectTasksList, setProjectTasksList] = useState<{ code: string; title: string }[]>([]);
  const [selectedTaskOption, setSelectedTaskOption] = usePageDraft(draft, "selectedTaskOption", "");
  const [taskSearchQuery, setTaskSearchQuery] = usePageDraft(draft, "taskSearchQuery", initialTaskCode || "");

  // Resolve the active project's real id: locked projects pass it in directly,
  // otherwise look it up from the loaded project list by the selected name.
  const activeProjectId = projectId || realProjects.find((p) => p.name === selectedProject)?.id;

  React.useEffect(() => {
    if (!isOpen || !activeProjectId) {
      return;
    }
    let cancelled = false;

    getTasksAction(activeProjectId)
      .then((tasks) => {
        if (cancelled) return;
        // Filter tasks: show ONLY tasks that have an owner assigned (excluding "Unassigned" tasks)
        const ownedTasks = tasks.filter((t) => {
          const mainOwner = t.owner;
          const ownerList = t.owners || [];
          return (
            Boolean(mainOwner && mainOwner !== "Unassigned") ||
            ownerList.some((o) => o && o !== "Unassigned")
          );
        });

        setProjectTasksList(ownedTasks.map((t) => ({ code: t.code || t.id, title: t.title })));
        if (initialTaskCode) {
          const match = ownedTasks.find((t) => (t.code || t.id) === initialTaskCode);
          if (match) {
            const option = `${match.code || match.id} - ${match.title}`;
            setTaskSearchQuery(option);
            setSelectedTaskOption(option);
          }
        }
      })
      .catch((err) => console.error("Failed to load project tasks:", err));

    return () => {
      cancelled = true;
    };
  }, [isOpen, activeProjectId, initialTaskCode]);

  // Clear a stale task selection when the user switches projects manually (not when the project list
  // first loads and resolves the id, which would wipe a restored draft's task).
  const [prevActiveProjectId, setPrevActiveProjectId] = useState(activeProjectId);
  if (activeProjectId !== prevActiveProjectId) {
    setPrevActiveProjectId(activeProjectId);
    if (prevActiveProjectId !== undefined) {
      setSelectedTaskOption("");
      setTaskSearchQuery(initialTaskCode || "");
    }
    if (!activeProjectId) {
      setProjectTasksList([]);
    }
  }

  const allTaskOptions = activeProjectId ? projectTasksList : FALLBACK_TASK_OPTIONS;

  const [isGeneralLog, setIsGeneralLog] = usePageDraft(draft, "isGeneralLog", false);
  const [logTitle, setLogTitle] = usePageDraft(draft, "logTitle", "");
  
  // Section toggle
  const [isTimeLogInfoExpanded, setIsTimeLogInfoExpanded] = usePageViewState("NewTimeLogModal:isTimeLogInfoExpanded", true);

  // Time Log Info state
  const [logDate, setLogDate] = usePageDraft(draft, "logDate", todayDdMmYyyy());

  // The log always belongs to whoever is signed in and adding it — the server
  // attributes it to the session user regardless, so this just mirrors that.
  const [currentUserName, setCurrentUserName] = useState("");

  React.useEffect(() => {
    if (!isOpen) return;
    getCurrentUserContextAction()
      .then((ctx) => setCurrentUserName(ctx?.name || ""))
      .catch((err) => console.error("Failed to load current user:", err));
  }, [isOpen]);

  const [useHoursMode, setUseHoursMode] = usePageDraft(draft, "useHoursMode", false);
  // Default times worked out once (last 30 minutes), like useState's initializer.
  const [defaultTimes] = useState(() => ({
    start: formatTime12h(new Date(Date.now() - 30 * 60000)),
    end: formatTime12h(new Date()),
  }));
  const [startTime, setStartTime] = usePageDraft(draft, "startTime", defaultTimes.start);
  const [endTime, setEndTime] = usePageDraft(draft, "endTime", defaultTimes.end);
  const [hoursDuration, setHoursDuration] = usePageDraft(draft, "hoursDuration", "00:30");
  const [billingType, setBillingType] = usePageDraft<"Billable" | "Non Billable">(draft, "billingType", "Billable");

  // Rich Text Editor states
  const [notesText, setNotesText] = usePageDraft(draft, "notesText", "");
  const [fontFamily, setFontFamily] = useState("Poppins");
  const [fontSize, setFontSize] = useState("13");
  const [isBold, setIsBold] = useState(false);
  const [isItalic, setIsItalic] = useState(false);
  const [isUnderline, setIsUnderline] = useState(false);
  const [isStrikethrough, setIsStrikethrough] = useState(false);

  // Future date check and submission states
  const [dateError, setDateError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");

  // Coming back to a draft that was left open: keep it instead of re-filling the form once.
  const hadDraft = useHadPageDraftOnMount(draft);
  const keepDraftRef = React.useRef(hadDraft);
  React.useEffect(() => {
    if (isOpen && keepDraftRef.current) {
      keepDraftRef.current = false;
    } else if (isOpen) {
      if (editingLog) {
        setSelectedProject(editingLog.project || projectName || initialProject || "");
        const taskOpt = editingLog.taskCode
          ? `${editingLog.taskCode} - ${editingLog.title}`
          : (editingLog.title || "");
        setTaskSearchQuery(taskOpt);
        setSelectedTaskOption(editingLog.taskCode ? taskOpt : "");
        setLogTitle(editingLog.title || "");
        setIsGeneralLog(!editingLog.taskCode);
        setLogDate(editingLog.date || initialDate || "");
        if (editingLog.userName) {
          setCurrentUserName(editingLog.userName);
        }
        setBillingType(editingLog.billingType === "BILLABLE" ? "Billable" : "Non Billable");
        setNotesText(editingLog.remarks || "");

        if (editingLog.timePeriod && (editingLog.timePeriod.includes("-") || editingLog.timePeriod.includes("–"))) {
          const parts = editingLog.timePeriod.split(/[-–]/).map((p) => p.trim());
          if (parts.length === 2 && parts[0] && parts[1]) {
            setStartTime(parts[0]);
            setEndTime(parts[1]);
            setUseHoursMode(false);
          } else {
            setHoursDuration(editingLog.duration || "00:30");
            setUseHoursMode(true);
          }
        } else {
          setHoursDuration(editingLog.duration || "00:30");
          setUseHoursMode(true);
        }
      } else {
        setSelectedProject(projectName || initialProject || "");
        setTaskSearchQuery(initialTaskCode || "");
        setSelectedTaskOption("");
        setLogTitle("");
        setIsGeneralLog(false);
        if (initialDate) {
          setLogDate(initialDate);
        } else {
          const today = new Date();
          const dd = String(today.getDate()).padStart(2, "0");
          const mm = String(today.getMonth() + 1).padStart(2, "0");
          const yyyy = today.getFullYear();
          setLogDate(`${dd}/${mm}/${yyyy}`);
        }
        const now = new Date();
        const thirtyMinsAgo = new Date(now.getTime() - 30 * 60000);
        const startStr = formatTime12h(thirtyMinsAgo);
        const endStr = formatTime12h(now);
        setStartTime(startStr);
        setEndTime(endStr);
        setHoursDuration("00:30");
        setUseHoursMode(false);
        setNotesText("");
        setBillingType("Billable");
      }
      setDateError("");
      setSubmitError("");
    }
  }, [isOpen, editingLog, initialDate, initialProject, initialTaskCode, projectName]);

  // Time & Duration Validation Helpers
  const isValidTimeFormat = (val: string): boolean => {
    if (!val || !val.trim()) return false;
    const trimmed = val.trim();
    // 12-hr (10:27 am, 9:15 PM) or 24-hr (14:30, 09:15)
    const regex = /^(0?[1-9]|1[0-2]):[0-5][0-9]\s*(am|pm|AM|PM)$|^(0?[0-9]|1[0-9]|2[0-3]):[0-5][0-9]$/;
    return regex.test(trimmed);
  };

  // Parses "10:27 am" or "14:30" into minutes-since-midnight
  const parseTimeToMinutes = (val: string): number | null => {
    const trimmed = val.trim();
    const match12 = trimmed.match(/^(0?[1-9]|1[0-2]):([0-5][0-9])\s*(am|pm)$/i);
    if (match12) {
      let h = parseInt(match12[1], 10);
      const m = parseInt(match12[2], 10);
      const period = match12[3].toLowerCase();
      if (period === "pm" && h !== 12) h += 12;
      if (period === "am" && h === 12) h = 0;
      return h * 60 + m;
    }
    const match24 = trimmed.match(/^([01]?[0-9]|2[0-3]):([0-5][0-9])$/);
    if (match24) {
      return parseInt(match24[1], 10) * 60 + parseInt(match24[2], 10);
    }
    return null;
  };

  const isValidDurationFormat = (val: string): boolean => {
    if (!val || !val.trim()) return false;
    const trimmed = val.trim();
    // HH:MM (00:30, 02:15) or numeric hours (1.5, 2)
    const regex = /^(\d+):([0-5][0-9])$|^(\d+(\.\d+)?)$/;
    return regex.test(trimmed);
  };

  // "Enter Hours" input: "01:30" is HH:MM, a bare number like "1.5" means hours.
  // (parseDurationMinutes alone would read a bare number as minutes.)
  const hoursInputToMinutes = (val: string): number => {
    const trimmed = val.trim();
    if (/^\d+(\.\d+)?$/.test(trimmed)) return Math.round(parseFloat(trimmed) * 60);
    return parseDurationMinutes(trimmed);
  };


  const isSelectedDateToday = React.useMemo(() => {
    if (!logDate) return false;
    const parts = logDate.split(/[/.-]/);
    if (parts.length !== 3) return false;
    let d: number, m: number, y: number;
    if (parts[0].length === 4) {
      y = parseInt(parts[0], 10);
      m = parseInt(parts[1], 10) - 1;
      d = parseInt(parts[2], 10);
    } else {
      d = parseInt(parts[0], 10);
      m = parseInt(parts[1], 10) - 1;
      y = parseInt(parts[2], 10);
    }
    const today = new Date();
    return y === today.getFullYear() && m === today.getMonth() && d === today.getDate();
  }, [logDate]);

  const timeError = React.useMemo(() => {
    if (!useHoursMode) {
      if (startTime && !isValidTimeFormat(startTime)) {
        return "Invalid start time format (e.g. 10:27 am or 14:30)";
      }
      if (endTime && !isValidTimeFormat(endTime)) {
        return "Invalid end time format (e.g. 10:27 am or 14:30)";
      }
      if (startTime && endTime && isValidTimeFormat(startTime) && isValidTimeFormat(endTime)) {
        const startMin = parseTimeToMinutes(startTime);
        const endMin = parseTimeToMinutes(endTime);
        if (startMin !== null && endMin !== null) {
          if (isSelectedDateToday) {
            const now = new Date();
            const currentMin = now.getHours() * 60 + now.getMinutes();
            if (startMin > currentMin || endMin > currentMin) {
              return "Effort logging is not allowed for future dates and times.";
            }
          }
          // Any length is fine within the day; an end before the start would run past midnight.
          if (endMin <= startMin) {
            return `End time must be after Start time. ${SAME_DAY_LOG_ERROR}`;
          }
        }
      }
    } else {
      if (hoursDuration && !isValidDurationFormat(hoursDuration)) {
        return "Invalid duration format (e.g. 00:30 or 1.5)";
      }
      if (hoursDuration && isValidDurationFormat(hoursDuration)) {
        const mins = hoursInputToMinutes(hoursDuration);
        if (mins <= 0) {
          return "Duration must be greater than 0.";
        }
        if (mins > MAX_LOG_MINUTES) {
          return MAX_LOG_DURATION_ERROR;
        }
      }
    }
    return "";
  }, [useHoursMode, startTime, endTime, hoursDuration, isSelectedDateToday]);

  // Daily Log Hours, derived live from Start/End Time whenever the time period changes
  const computedRangeDuration = React.useMemo(() => {
    if (useHoursMode) return null;
    const startMin = parseTimeToMinutes(startTime);
    const endMin = parseTimeToMinutes(endTime);
    if (startMin === null || endMin === null) return null;
    const diff = endMin - startMin;
    if (diff <= 0) return null; // runs past midnight — flagged by timeError
    return `${String(Math.floor(diff / 60)).padStart(2, "0")}:${String(diff % 60).padStart(2, "0")}`;
  }, [useHoursMode, startTime, endTime]);

  if (!isOpen) return null;

  const handleDateChange = (val: string) => {
    setLogDate(val);
    const parts = val.split(/[/.-]/);
    if (parts.length === 3) {
      let d: number, m: number, y: number;
      if (parts[0].length === 4) {
        y = parseInt(parts[0], 10);
        m = parseInt(parts[1], 10) - 1;
        d = parseInt(parts[2], 10);
      } else {
        d = parseInt(parts[0], 10);
        m = parseInt(parts[1], 10) - 1;
        y = parseInt(parts[2], 10);
      }
      const selected = new Date(y, m, d);
      const today = new Date();
      today.setHours(23, 59, 59, 999);
      if (selected > today) {
        setDateError("Effort logging is not allowed for future dates and times.");
      } else {
        setDateError("");
      }
    } else {
      setDateError("");
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (dateError || timeError) return;
    // The project picker is no longer a native <select required>, so check it here.
    if (!selectedProject) {
      setSubmitError("Select a project first.");
      return;
    }
    if (!notesText.trim()) {
      setIsTimeLogInfoExpanded(true);
      setSubmitError(NOTES_REQUIRED_ERROR);
      return;
    }
    setSubmitError("");

    setIsSubmitting(true);

    const title = isGeneralLog
      ? logTitle || "General Effort Log"
      : taskSearchQuery || "Task Log";

    let durationStr = "00:00";
    let timePeriodStr = "";

    if (useHoursMode) {
      // Normalize to HH:MM so the stored duration is unambiguous ("1.5" -> "01:30").
      durationStr = formatDurationDisplay(hoursInputToMinutes(hoursDuration));
      timePeriodStr = "";
    } else {
      const rangeMins = calculateMinutesFromTimeRange(startTime, endTime);
      durationStr = formatDurationDisplay(rangeMins || 0);
      timePeriodStr = formatTimePeriodRange(startTime, endTime);
    }

    const taskCode = !isGeneralLog && taskSearchQuery
      ? taskSearchQuery.split(" - ")[0].trim()
      : undefined;

    if (editingLog) {
      const updatedLogData: TimeLogEntry = {
        ...editingLog,
        title: title,
        project: selectedProject,
        taskCode,
        duration: durationStr,
        timePeriod: timePeriodStr,
        date: logDate,
        billingType: billingType === "Billable" ? "BILLABLE" : "NON BILLABLE",
        remarks: notesText.trim(),
      };

      try {
        await updateTimeLogAction(editingLog.id, updatedLogData);
        if (onLogUpdated) {
          onLogUpdated(updatedLogData);
        }
        setIsSubmitting(false);
        close();
      } catch (err) {
        console.error("Failed to update time log:", err);
        setSubmitError("Failed to update effort log. Please try again.");
        setIsSubmitting(false);
      }
    } else {
      const newLogData: TimeLogEntry = {
        id: `tl-${Date.now()}`,
        code: `TL-${Math.floor(1000 + Math.random() * 9000)}`,
        title: title,
        project: selectedProject,
        taskCode,
        duration: durationStr,
        timePeriod: timePeriodStr,
        date: logDate,
        billingType: billingType === "Billable" ? "BILLABLE" : "NON BILLABLE",
        remarks: notesText.trim(),
        approvalStatus: "Pending",
      };

      try {
        const savedLog = await createTimeLogAction(newLogData, projectId);
        if (onLogAdded) {
          onLogAdded(savedLog);
        }
        setIsSubmitting(false);
        close();
      } catch (err) {
        console.error("Failed to save time log:", err);
        setSubmitError("Failed to add effort log. Please try again.");
        setIsSubmitting(false);
      }
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-in fade-in duration-150">
      <div className="w-full max-w-[620px] rounded-lg border border-border bg-card text-card-foreground shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Modal Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-border bg-muted/30">
          <h2 className="text-base font-bold text-foreground tracking-wide">
            {editingLog ? "Edit Effort Log" : "New Effort Log"}
          </h2>
          <div className="flex items-center gap-3">
            {selectedProject && (
              <div className="flex items-center gap-1.5 px-2.5 py-1 rounded text-xs bg-muted text-muted-foreground border border-border font-medium">
                <span>{selectedProject}</span>
                <Lock size={12} className="text-muted-foreground" />
              </div>
            )}
            <button
              type="button"
              onClick={close}
              className="text-muted-foreground hover:text-foreground p-1 rounded hover:bg-accent transition-colors"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Scrollable Form Body */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6 space-y-5 text-xs">
          {/* Information Alert Box using app info tokens */}
          <div className="flex items-center gap-2.5 rounded-md border border-info/30 bg-info/10 px-4 py-3 text-foreground">
            <Info size={16} className="text-info shrink-0" />
            <span className="text-[12px] font-medium">
              Effort logging is not allowed for future dates and times
            </span>
          </div>

          {dateError && (
            <div className="rounded-md border border-destructive/40 bg-destructive/10 px-4 py-2 text-destructive text-xs font-medium">
              {dateError}
            </div>
          )}

          {/* Field: Project */}
          <div className="space-y-1.5">
            <label className="font-semibold text-muted-foreground flex items-center gap-0.5 text-xs">
              Project<span className="text-destructive">*</span>
            </label>
            {isProjectLocked ? (
              <div className="flex items-center gap-2 rounded-md border border-input bg-muted/40 px-3.5 py-2 text-xs text-foreground">
                <Lock size={13} className="text-muted-foreground" />
                <span>{projectName}</span>
              </div>
            ) : (
              // Searchable, fixed-height list: 5 projects visible, the rest scroll.
              <SearchableSelect
                value={selectedProject}
                onChange={setSelectedProject}
                options={realProjects.map((p) => ({ value: p.name, label: p.name }))}
                placeholder={realProjects.length === 0 ? "Loading projects..." : "Select Project"}
                searchPlaceholder="Search projects..."
                maxVisibleRows={PICKER_VISIBLE_ROWS}
                className={PICKER_TRIGGER_CLASS}
                contentClassName={PICKER_CONTENT_CLASS}
              />
            )}
          </div>

          {/* Conditional Field: Tasks/Bugs */}
          {selectedProject && (
            <div className="space-y-1.5 animate-in fade-in duration-200">
              <label className="font-semibold text-muted-foreground flex items-center gap-0.5 text-xs">
                Tasks/Bugs<span className="text-destructive">*</span>
              </label>

              {!isGeneralLog ? (
                <div className="space-y-1.5">
                  {/* Searchable, fixed-height list: 5 tasks visible, the rest scroll. Search matches code or title. */}
                  <SearchableSelect
                    value={taskSearchQuery}
                    onChange={(val) => {
                      setTaskSearchQuery(val);
                      setSelectedTaskOption(val);
                    }}
                    options={allTaskOptions.map((t) => ({ value: `${t.code} - ${t.title}`, label: `${t.code}: ${t.title}` }))}
                    placeholder="General / Direct Project Effort Log (No Task)"
                    searchPlaceholder="Search tasks by code or title..."
                    maxVisibleRows={PICKER_VISIBLE_ROWS}
                    className={PICKER_TRIGGER_CLASS}
                    contentClassName={PICKER_CONTENT_CLASS}
                  />

                  {/* Enter General Log toggle (Commented out per user request)
                  <button
                    type="button"
                    onClick={() => setIsGeneralLog(true)}
                    className="text-primary hover:underline font-medium text-xs cursor-pointer"
                  >
                    Enter General Log
                  </button>
                  */}
                </div>
              ) : (
                <div className="space-y-1.5">
                  <input
                    type="text"
                    required
                    value={logTitle}
                    onChange={(e) => setLogTitle(e.target.value)}
                    placeholder="Enter general log title..."
                    className="w-full rounded-md border border-input bg-background px-3.5 py-2 text-xs text-foreground outline-none focus:border-primary focus:ring-1 focus:ring-primary placeholder:text-muted-foreground/60"
                  />
                  {/* Select Task/Bug Log toggle (Commented out per user request)
                  <button
                    type="button"
                    onClick={() => setIsGeneralLog(false)}
                    className="text-primary hover:underline font-medium text-xs cursor-pointer"
                  >
                    Select Task/Bug Log
                  </button>
                  */}
                </div>
              )}
            </div>
          )}

          {/* Time Log Information Accordion */}
          {selectedProject && (
            <div className="space-y-4 pt-1 animate-in fade-in duration-200">
              {/* Accordion Toggle Header */}
              <button
                type="button"
                onClick={() => setIsTimeLogInfoExpanded(!isTimeLogInfoExpanded)}
                className="flex items-center gap-2 font-bold text-foreground text-xs hover:text-primary transition-colors w-full text-left"
              >
                {isTimeLogInfoExpanded ? (
                  <ChevronDown size={16} className="text-muted-foreground" />
                ) : (
                  <ChevronUp size={16} className="text-muted-foreground" />
                )}
                <span>Effort Log Information</span>
              </button>

              {isTimeLogInfoExpanded && (
                <div className="space-y-4 pt-1">
                  {/* Row: Date & User */}
                  <div className="grid grid-cols-2 gap-4">
                    {/* Date */}
                    <div className="space-y-1.5">
                      <label className="font-semibold text-muted-foreground flex items-center gap-0.5 text-xs">
                        Date<span className="text-destructive">*</span>
                      </label>
                      <div className="relative">
                        <input
                          type="text"
                          required
                          value={logDate}
                          onChange={(e) => handleDateChange(e.target.value)}
                          placeholder="DD/MM/YYYY"
                          className="w-full rounded-md border border-input bg-background px-3.5 py-2 text-xs text-foreground outline-none focus:border-primary focus:ring-1 focus:ring-primary pr-10"
                        />
                        <Calendar
                          size={15}
                          className="absolute right-3 top-2.5 text-muted-foreground pointer-events-none"
                        />
                      </div>
                    </div>

                    {/* User */}
                    <div className="space-y-1.5">
                      <label className="font-semibold text-muted-foreground flex items-center gap-1 text-xs">
                        <span>User</span>
                        <span className="text-destructive">*</span>
                        <Info size={13} className="text-info shrink-0" />
                      </label>
                      <div className="flex items-center gap-2 rounded-md border border-input bg-muted/40 px-3.5 py-2 text-xs text-foreground">
                        <Lock size={13} className="text-muted-foreground shrink-0" />
                        <span>{currentUserName || "Loading..."}</span>
                      </div>
                    </div>
                  </div>

                  {/* Row: Daily Log & Billing Type */}
                  <div className="grid grid-cols-2 gap-4">
                    {/* Daily Log */}
                    <div className="space-y-1.5">
                      <label className="font-semibold text-muted-foreground flex items-center gap-0.5 text-xs">
                        Daily Log<span className="text-destructive">*</span>
                      </label>

                      {!useHoursMode ? (
                        <div className="space-y-1.5">
                          <div className="flex items-center gap-2">
                            <input
                              type="text"
                              value={startTime}
                              onChange={(e) => setStartTime(e.target.value)}
                              placeholder="10:27 am"
                              className={`w-full rounded-md border bg-background px-3 py-2 text-xs text-foreground text-center outline-none focus:ring-1 ${
                                startTime && !isValidTimeFormat(startTime)
                                  ? "border-destructive focus:ring-destructive"
                                  : "border-input focus:border-primary focus:ring-primary"
                              }`}
                            />
                            <span className="text-muted-foreground text-xs font-medium">to</span>
                            <input
                              type="text"
                              value={endTime}
                              onChange={(e) => setEndTime(e.target.value)}
                              placeholder="10:27 am"
                              className={`w-full rounded-md border bg-background px-3 py-2 text-xs text-foreground text-center outline-none focus:ring-1 ${
                                endTime && !isValidTimeFormat(endTime)
                                  ? "border-destructive focus:ring-destructive"
                                  : "border-input focus:border-primary focus:ring-primary"
                              }`}
                            />
                          </div>
                          {computedRangeDuration && (
                            <p className="text-xs font-semibold text-foreground">
                              Daily Log Hours: <span className="font-mono text-primary">{computedRangeDuration} h</span>
                            </p>
                          )}
                          <button
                            type="button"
                            onClick={() => setUseHoursMode(true)}
                            className="text-primary hover:underline font-medium text-xs cursor-pointer"
                          >
                            Enter Hours
                          </button>
                        </div>
                      ) : (
                        <div className="space-y-1.5">
                          <input
                            type="text"
                            value={hoursDuration}
                            onChange={(e) => setHoursDuration(e.target.value)}
                            placeholder="00:30"
                            className={`w-full rounded-md border bg-background px-3 py-2 text-xs text-foreground outline-none focus:ring-1 ${
                              hoursDuration && !isValidDurationFormat(hoursDuration)
                                ? "border-destructive focus:ring-destructive"
                                : "border-input focus:border-primary focus:ring-primary"
                            }`}
                          />
                          <button
                            type="button"
                            onClick={() => setUseHoursMode(false)}
                            className="text-primary hover:underline font-medium text-xs cursor-pointer"
                          >
                            Enter Time Range
                          </button>
                        </div>
                      )}
                      {timeError && (
                        <p className="text-xs font-semibold text-destructive pt-0.5">
                          {timeError}
                        </p>
                      )}
                    </div>

                    {/* Billing Type */}
                    <div className="space-y-1.5">
                      <label className="font-semibold text-muted-foreground text-xs">
                        Billing Type
                      </label>
                      <div className="relative">
                        <select
                          value={billingType}
                          onChange={(e) =>
                            setBillingType(e.target.value as "Billable" | "Non Billable")
                          }
                          className="w-full appearance-none rounded-md border border-input bg-background px-3.5 py-2 text-xs text-foreground outline-none focus:border-primary focus:ring-1 focus:ring-primary cursor-pointer pr-10"
                        >
                          <option value="Billable" className="bg-background text-foreground">Billable</option>
                          <option value="Non Billable" className="bg-background text-foreground">Non Billable</option>
                        </select>
                        <ChevronDown
                          size={16}
                          className="absolute right-3 top-2.5 text-muted-foreground pointer-events-none"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Notes Section with Rich Editor Toolbar */}
                  <div className="space-y-1.5 pt-1">
                    <label className="font-semibold text-muted-foreground text-xs">
                      Notes <span className="text-destructive">*</span>
                    </label>

                    <div className="rounded-md border border-input bg-background overflow-hidden focus-within:border-primary focus-within:ring-1 focus-within:ring-primary">
                      {/* Editor Toolbar (Commented out per user request) ────────────────
                      <div className="flex flex-wrap items-center gap-1.5 px-2.5 py-1.5 border-b border-border bg-muted/40">
                        <button
                          type="button"
                          onClick={() => setIsBold(!isBold)}
                          className={`p-1.5 rounded hover:bg-accent ${
                            isBold ? "bg-accent text-foreground" : "text-muted-foreground"
                          }`}
                          title="Bold"
                        >
                          <Bold size={13} />
                        </button>

                        <button
                          type="button"
                          onClick={() => setIsItalic(!isItalic)}
                          className={`p-1.5 rounded hover:bg-accent ${
                            isItalic ? "bg-accent text-foreground" : "text-muted-foreground"
                          }`}
                          title="Italic"
                        >
                          <Italic size={13} />
                        </button>

                        <button
                          type="button"
                          onClick={() => setIsUnderline(!isUnderline)}
                          className={`p-1.5 rounded hover:bg-accent ${
                            isUnderline ? "bg-accent text-foreground" : "text-muted-foreground"
                          }`}
                          title="Underline"
                        >
                          <Underline size={13} />
                        </button>

                        <button
                          type="button"
                          onClick={() => setIsStrikethrough(!isStrikethrough)}
                          className={`p-1.5 rounded hover:bg-accent ${
                            isStrikethrough ? "bg-accent text-foreground" : "text-muted-foreground"
                          }`}
                          title="Strikethrough"
                        >
                          <Strikethrough size={13} />
                        </button>

                        <div className="h-4 w-px bg-border mx-0.5" />

                        <select
                          value={fontFamily}
                          onChange={(e) => setFontFamily(e.target.value)}
                          className="bg-transparent text-foreground text-xs outline-none cursor-pointer px-1"
                        >
                          <option value="Poppins" className="bg-background text-foreground">Poppins</option>
                        </select>

                        <select
                          value={fontSize}
                          onChange={(e) => setFontSize(e.target.value)}
                          className="bg-transparent text-foreground text-xs outline-none cursor-pointer px-1"
                        >
                          <option value="12" className="bg-background text-foreground">12</option>
                          <option value="13" className="bg-background text-foreground">13</option>
                          <option value="14" className="bg-background text-foreground">14</option>
                        </select>

                        <div className="h-4 w-px bg-border mx-0.5" />

                        <button
                          type="button"
                          className="p-1 text-muted-foreground hover:text-foreground rounded hover:bg-accent"
                          title="Text Alignment"
                        >
                          <AlignLeft size={13} />
                        </button>

                        <button
                          type="button"
                          className="p-1 text-muted-foreground hover:text-foreground rounded hover:bg-accent"
                          title="Bullet List"
                        >
                          <List size={13} />
                        </button>

                        <button
                          type="button"
                          className="p-1 text-muted-foreground hover:text-foreground rounded hover:bg-accent"
                          title="Numbered List"
                        >
                          <ListOrdered size={13} />
                        </button>

                        <div className="h-4 w-px bg-border mx-0.5" />

                        <button
                          type="button"
                          className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-purple-500/20 text-purple-600 dark:text-purple-300 border border-purple-500/30 text-xs font-semibold hover:bg-purple-500/30"
                          title="AI Assistant"
                        >
                          <Sparkles size={11} />
                          <ChevronDown size={10} />
                        </button>

                        <div className="flex-1" />

                        <button
                          type="button"
                          className="p-1 text-muted-foreground hover:text-foreground rounded hover:bg-accent"
                          title="Maximize"
                        >
                          <Maximize2 size={13} />
                        </button>
                      </div>
                      ──────────────────────────────────────────────────────────────────────────── */}

                      {/* Text Area */}
                      <textarea
                        rows={3}
                        value={notesText}
                        onChange={(e) => setNotesText(e.target.value)}
                        placeholder="Add notes or task details..."
                        className="w-full bg-transparent p-3 text-xs text-foreground outline-none resize-y min-h-[70px]"
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Action Buttons using App Theme Buttons */}
          <div className="flex items-center gap-3 pt-4 border-t border-border">
            <button
              type="submit"
              disabled={isSubmitting || !!dateError || !!timeError}
              className="bg-primary hover:bg-primary/90 disabled:opacity-50 text-primary-foreground font-semibold px-6 py-2 rounded-md text-xs transition-colors flex items-center gap-2 shadow-xs cursor-pointer"
            >
              {isSubmitting && <Loader2 size={14} className="animate-spin" />}
              {editingLog ? "Update" : "Add"}
            </button>
            <button
              type="button"
              onClick={close}
              className="border border-border bg-background hover:bg-accent text-foreground font-semibold px-6 py-2 rounded-md text-xs transition-colors cursor-pointer"
            >
              Cancel
            </button>
            {submitError && <p className="text-xs text-destructive">{submitError}</p>}
          </div>
        </form>
      </div>
    </div>
  );
}
