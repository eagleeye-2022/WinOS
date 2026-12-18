"use client";

import { useState, useEffect, useTransition, useRef } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  Plus,
  Trash2,
  Share2,
  Calendar,
  X,
  CheckSquare,
  Square,
  ChevronRight,
  ChevronDown,
  PanelLeftClose,
  PanelLeftOpen,
  Users,
  GripVertical,
  Pencil,
  FileText,
  Loader2,
  FolderKanban,
  Search,
} from "lucide-react";
import { cn, toTitleText } from "@/lib/utils";
import { UserAvatar } from "@/components/shared/user-avatar";
import { UserName } from "@/components/shared/user-card";
import { shortProjectName } from "@/features/projects/utils/project-name";
import dynamic from "next/dynamic";

const RichTextEditor = dynamic(() => import("@/components/RichTextEditor"), {
  ssr: false,
});
import { NotesTopNav } from "./notes-top-nav";
import { EditNoteModal } from "./edit-note-modal";
import { createBoard } from "../actions/create-board";
import { createThread } from "../actions/create-thread";
import { updateBoard } from "../actions/update-board";
import { updateThread } from "../actions/update-thread";
import { shareBoard } from "../actions/share-board";
import { deleteBoard } from "../actions/delete-board";
import { deleteThread } from "../actions/delete-thread";
import { shareThread } from "../actions/share-thread";
import { createBoardNote } from "../actions/create-board-note";
import { deleteBoardNote } from "../actions/delete-board-note";
import { shareBoardNote } from "../actions/share-board-note";
import { toggleBoardNoteItem } from "../actions/toggle-board-note-item";
import { moveBoardNote } from "../actions/move-board-note";
import { shareNoteToProjects } from "../actions/share-note-to-projects";
import { usePageViewState } from "@/lib/navigation/use-url-state";


type UserBasic = {
  id: string;
  name: string | null;
  email: string;
  image: string | null;
  title: string | null;
  role?: string | null;
};

type ChecklistItem = {
  id: string;
  text: string;
  checked: boolean;
  position: number;
};

type BoardNoteData = {
  id: string;
  title: string | null;
  content: string;
  color: string | null;
  deadline: Date | null;
  threadId: string;
  authorId: string;
  author: UserBasic;
  shares: { userId: string }[];
  checklistItems: ChecklistItem[];
  /** Projects this card is shared to (Project iNotes). */
  projectShares?: { projectId: string; project?: { name: string } | null }[];
  createdAt: Date;
  updatedAt: Date;
};

type ShareableProjectOption = { id: string; code: string | null; name: string };

type ThreadData = {
  id: string;
  title: string;
  boardId: string;
  authorId: string;
  author: UserBasic;
  shares: { userId: string; canEdit: boolean }[];
  notes: BoardNoteData[];
  createdAt: Date;
  updatedAt: Date;
};

type BoardShareEntry = {
  userId: string;
  canEdit: boolean;
  user: UserBasic;
};

type BoardData = {
  id: string;
  name: string;
  ownerId: string;
  type: string;
  createdAt: Date;
  updatedAt: Date;
  shares: BoardShareEntry[];
};

type HistoryNoteData = BoardNoteData & {
  thread: {
    id: string;
    title: string;
    boardId: string;
  };
};

type NotesWorkspaceProps = {
  initialBoards: BoardData[];
  historyNotes: HistoryNoteData[];
  allUsers: UserBasic[];
  userId: string;
  isManager: boolean;
  pageOwnerId?: string;
  /** Projects the user may share cards to (Project iNotes). Omitted → no "Share to project" button. */
  shareableProjects?: ShareableProjectOption[];
};

const PASTEL_COLORS = [
  "#ffffff", // White
  "#fffbeb", // Soft Amber
  "#f0fdf4", // Soft Emerald
  "#eff6ff", // Soft Blue
  "#faf5ff", // Soft Purple
  "#fff1f2", // Soft Rose
  "#f0f9ff", // Soft Sky
  "#fdf2f8", // Soft Pink
];

const getCardBg = (color?: string | null) => {
  if (!color || color === "#ffffff" || color === "transparent") {
    return {
      light: "rgba(255, 255, 255, 0.95)",
      dark: "#1e2430",
      border: "#3b82f6",
    };
  }
  const hex = color.toLowerCase();
  if (hex === "#fef9c3" || hex === "#fffbeb") return { light: color, dark: "#1e1b13", border: "#eab308" };
  if (hex === "#dcfce7" || hex === "#f0fdf4") return { light: color, dark: "#12251a", border: "#22c55e" };
  if (hex === "#dbeafe" || hex === "#eff6ff") return { light: color, dark: "#132238", border: "#3b82f6" };
  if (hex === "#fce7f3" || hex === "#fdf2f8") return { light: color, dark: "#281523", border: "#ec4899" };
  if (hex === "#f3e8ff" || hex === "#faf5ff") return { light: color, dark: "#21152d", border: "#a855f7" };
  if (hex === "#ffedd5" || hex === "#fff1f2") return { light: color, dark: "#2a1b12", border: "#f97316" };

  return {
    light: color,
    dark: "#1e2430",
    border: color,
  };
};

export function NotesWorkspace({
  initialBoards,
  historyNotes,
  allUsers,
  userId,
  isManager,
  pageOwnerId,
  shareableProjects = [],
}: NotesWorkspaceProps) {
  const router = useRouter();
  const [boards, setBoards] = useState<BoardData[]>(initialBoards);
  const [activeBoardId, setActiveBoardId] = useState<string | null>(() => {
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const bId = params.get("boardId") || localStorage.getItem("winos_active_board_id");
      if (bId && initialBoards.some((b) => b.id === bId)) {
        return bId;
      }
    }
    return initialBoards[0]?.id || null;
  });
  const [threads, setThreads] = useState<ThreadData[]>([]);
  const [loadingThreads, setLoadingThreads] = useState(false);
  const [isSidebarOpen, setIsSidebarOpen] = usePageViewState("NotesWorkspace:isSidebarOpen", true);
  const [isBoardSectionOpen, setIsBoardSectionOpen] = usePageViewState("NotesWorkspace:isBoardSectionOpen", true);

  // Sync props to state during render
  const [prevHistoryNotes, setPrevHistoryNotes] = useState(historyNotes);
  const [historyList, setHistoryList] = useState<HistoryNoteData[]>(historyNotes);
  const historyIds = historyNotes.map((n) => n.id).join(",");
  const prevHistoryIds = prevHistoryNotes.map((n) => n.id).join(",");
  if (historyIds !== prevHistoryIds) {
    setPrevHistoryNotes(historyNotes);
    setHistoryList(historyNotes);
  }


  const [prevInitialBoards, setPrevInitialBoards] = useState(initialBoards);
  const boardIds = initialBoards.map((b) => b.id).join(",");
  const prevBoardIds = prevInitialBoards.map((b) => b.id).join(",");
  if (boardIds !== prevBoardIds) {
    setPrevInitialBoards(initialBoards);
    setBoards(initialBoards);
    if (initialBoards.length > 0) {
      const storedId = typeof window !== "undefined" ? localStorage.getItem("winos_active_board_id") : null;
      if (storedId && initialBoards.some((b) => b.id === storedId)) {
        setActiveBoardId(storedId);
      } else if (!activeBoardId || !initialBoards.some((b) => b.id === activeBoardId)) {
        setActiveBoardId(initialBoards[0].id);
      }
    }
  }

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const bId = params.get("boardId") || localStorage.getItem("winos_active_board_id");
    if (bId) {
      const exists = initialBoards.some((b) => b.id === bId);
      if (exists) {
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setActiveBoardId(bId);
      }
    }
    const view = params.get("view");
    if (view === "shared-by-me") {
      const el = document.getElementById("shared-by-me-section");
      if (el) el.scrollIntoView({ behavior: "smooth" });
    } else if (view === "shared-with-me") {
      const el = document.getElementById("shared-with-me-section");
      if (el) el.scrollIntoView({ behavior: "smooth" });
    }
  }, [initialBoards]);

  // Pointer drag-to-scroll logic for board container
  const boardRef = useRef<HTMLDivElement>(null);
  const isDragging = useRef(false);
  const startX = useRef(0);
  const scrollLeft = useRef(0);

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    // Do not initiate drag-scroll if clicking interactive elements or draggable threads/notes
    if (
      target.closest("button") ||
      target.closest("a") ||
      target.closest("input") ||
      target.closest("textarea") ||
      target.closest("select") ||
      target.closest("[draggable]")
    ) {
      return;
    }
    isDragging.current = true;
    if (boardRef.current) {
      boardRef.current.style.cursor = "grabbing";
      startX.current = e.pageX - boardRef.current.offsetLeft;
      scrollLeft.current = boardRef.current.scrollLeft;
    }
  };

  const handleMouseLeave = () => {
    isDragging.current = false;
    if (boardRef.current) {
      boardRef.current.style.cursor = "grab";
    }
  };

  const handleMouseUp = () => {
    isDragging.current = false;
    if (boardRef.current) {
      boardRef.current.style.cursor = "grab";
    }
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!isDragging.current || !boardRef.current) return;
    e.preventDefault();
    const x = e.pageX - boardRef.current.offsetLeft;
    const walk = (x - startX.current) * 1.5; // multiplier controls speed
    boardRef.current.scrollLeft = scrollLeft.current - walk;
  };

  const refreshHistory = async () => {
    try {
      const res = await fetch("/api/notes/history");
      if (res.ok) {
        const data = await res.json();
        setHistoryList(data);
      }
    } catch (err) {
      console.error("Failed to refresh history:", err);
    }
  };


  // Overlays & Form States
  const [showAddBoard, setShowAddBoard] = useState(false);
  const [newBoardName, setNewBoardName] = useState("");
  const [newBoardIsDsm, setNewBoardIsDsm] = useState(false);

  const [showNewThread, setShowNewThread] = useState(false);
  const [threadTitle, setThreadTitle] = useState("");
  const [threadNoteTitle, setThreadNoteTitle] = useState("");
  const [threadNoteType, setThreadNoteType] = useState<"TEXT" | "CHECKLIST">("TEXT");
  const [threadContent, setThreadContent] = useState("");
  const [threadChecklist, setThreadChecklist] = useState<string[]>([""]);
  const [threadDeadline, setThreadDeadline] = useState("");
  const [threadColor, setThreadColor] = useState("#ffffff");
  const [threadSharedUsers, setThreadSharedUsers] = useState<string[]>([]);

  const [activeThreadForNote, setActiveThreadForNote] = usePageViewState<string | null>("NotesWorkspace:activeThreadForNote", null);
  const [noteTitle, setNoteTitle] = useState("");
  const [noteContent, setNoteContent] = useState("");
  const [noteNoteType, setNoteNoteType] = useState<"TEXT" | "CHECKLIST">("TEXT");
  const [noteChecklist, setNoteChecklist] = useState<string[]>([""]);
  const [noteDeadline, setNoteDeadline] = useState("");
  const [noteColor, setNoteColor] = useState("#ffffff");

  const [editingBoard, setEditingBoard] = usePageViewState<{ id: string; name: string } | null>("NotesWorkspace:editingBoard", null);
  const [editingThread, setEditingThread] = usePageViewState<{ id: string; title: string } | null>("NotesWorkspace:editingThread", null);
  const [editingNote, setEditingNote] = useState<BoardNoteData | null>(null);
  const [sharingItem, setSharingItem] = useState<{
    type: "board" | "thread" | "note";
    id: string;
    existingShares: { userId: string; canEdit: boolean }[];
  } | null>(null);

  const [shareSelection, setShareSelection] = useState<{ userId: string; canEdit: boolean }[]>([]);

  // Project iNotes: "Share to project" dialog for one card.
  const [projectSharing, setProjectSharing] = useState<{
    noteId: string;
    selected: string[];
    /** Names of projects the card is already shared to (shown even if no longer shareable). */
    existingNames: Record<string, string>;
  } | null>(null);
  const [projectSearch, setProjectSearch] = useState("");

  const [isPending, startTransition] = useTransition();

  // Member search in the share dialogs (board collaborators, Share List / Share Note)
  const [collaboratorSearch, setCollaboratorSearch] = useState("");

  // Sync sharingItem selection during render
  const [prevSharingItem, setPrevSharingItem] = useState(sharingItem);
  if (sharingItem !== prevSharingItem) {
    setPrevSharingItem(sharingItem);
    setShareSelection(sharingItem ? sharingItem.existingShares : []);
    setCollaboratorSearch(""); // each share dialog opens with an empty member search
  }

  // The board currently on screen. Fetches started for another board (the user switched boards
  // while they were in flight) must not overwrite this board's lists.
  const activeBoardIdRef = useRef(activeBoardId);
  useEffect(() => {
    activeBoardIdRef.current = activeBoardId;
  }, [activeBoardId]);

  // On a manager's member-notes page, read the board's lists as that member sees them.
  const threadsQuery = pageOwnerId && pageOwnerId !== userId ? `?as=${encodeURIComponent(pageOwnerId)}` : "";
  const threadsUrl = (boardId: string) => `/api/boards/${boardId}/threads${threadsQuery}`;

  const refreshThreads = async () => {
    const boardId = activeBoardId;
    if (!boardId) return;
    try {
      const res = await fetch(threadsUrl(boardId));
      if (res.ok) {
        const data = await res.json();
        if (activeBoardIdRef.current === boardId) setThreads(data as ThreadData[]);
      }
    } catch (err) {
      console.error("Failed to refresh threads:", err);
    }
  };

  // Adjust state during render when activeBoardId changes
  const [prevActiveBoardId, setPrevActiveBoardId] = useState(activeBoardId);
  if (activeBoardId !== prevActiveBoardId) {
    setPrevActiveBoardId(activeBoardId);
    if (!activeBoardId) {
      setThreads([]);
    } else {
      setLoadingThreads(true);
    }
  }

  // Load threads when active board changes
  useEffect(() => {
    if (!activeBoardId) return;
    let cancelled = false;
    fetch(`/api/boards/${activeBoardId}/threads${threadsQuery}`)
      .then((res) => (res.ok ? res.json() : []))
      .then((data) => {
        if (!cancelled) setThreads(data as ThreadData[]);
      })
      .catch(() => {
        if (!cancelled) setThreads([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingThreads(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeBoardId, threadsQuery]);

  // ── Drag and Drop Handlers ──────────────────────────────────────────────────

  const handleDragThreadStart = (e: React.DragEvent, threadId: string) => {
    e.dataTransfer.setData("text/plain", JSON.stringify({ type: "thread", threadId }));
  };

  const handleDragCardStart = (e: React.DragEvent, noteId: string, sourceThreadId: string) => {
    e.stopPropagation();
    e.dataTransfer.setData("text/plain", JSON.stringify({ type: "card", noteId, sourceThreadId }));
  };

  const handleDrop = async (e: React.DragEvent, targetThreadId: string) => {
    e.preventDefault();
    try {
      const rawData = e.dataTransfer.getData("text/plain");
      if (!rawData) return;
      const data = JSON.parse(rawData);

      if (data.type === "thread") {
        if (data.threadId === targetThreadId) return;
        const draggedIndex = threads.findIndex((t) => t.id === data.threadId);
        const targetIndex = threads.findIndex((t) => t.id === targetThreadId);
        if (draggedIndex !== -1 && targetIndex !== -1) {
          const newThreads = [...threads];
          const [dragged] = newThreads.splice(draggedIndex, 1);
          newThreads.splice(targetIndex, 0, dragged);
          setThreads(newThreads);
        }
      } else if (data.type === "card") {
        const { noteId, sourceThreadId } = data;
        if (sourceThreadId === targetThreadId) return;

        const sourceThread = threads.find((t) => t.id === sourceThreadId);
        const targetThread = threads.find((t) => t.id === targetThreadId);
        if (!sourceThread || !targetThread) return;

        // Same rule as moveBoardNote: you must be able to edit the card and add to the target list.
        const note = sourceThread.notes.find((n) => n.id === noteId);
        if (!note || !canEditNote(note) || !canEditThread(targetThread)) return;

        // 1. Optimistic update
        const newThreads = threads.map((t) => {
          if (t.id === sourceThreadId) {
            return { ...t, notes: t.notes.filter((n) => n.id !== noteId) };
          }
          if (t.id === targetThreadId) {
            return { ...t, notes: [...t.notes, note] };
          }
          return t;
        });
        setThreads(newThreads);

        // 2. Persist in DB
        startTransition(async () => {
          const formData = new FormData();
          formData.append("noteId", noteId);
          formData.append("targetThreadId", targetThreadId);
          const res = await moveBoardNote({}, formData);
          if (res.message !== "moved") alert(res.message || "Failed to move note.");
          await Promise.all([refreshThreads(), refreshHistory()]);
        });
      }
    } catch (err) {
      console.error("Drop error:", err);
    }
  };

  // Real-time synchronization: poll board threads in the background
  useEffect(() => {
    if (!activeBoardId) return;

    const interval = setInterval(() => {
      // Pause sync if user is typing or has an overlay active
      const isUserActive =
        showAddBoard ||
        showNewThread ||
        editingNote !== null ||
        sharingItem !== null ||
        projectSharing !== null ||
        activeThreadForNote !== null;

      if (!isUserActive && !isPending) {
        const boardId = activeBoardId;
        fetch(`/api/boards/${boardId}/threads${threadsQuery}`)
          .then((res) => (res.ok ? res.json() : null))
          .then((data) => {
            if (data && activeBoardIdRef.current === boardId) setThreads(data as ThreadData[]);
          })
          .catch((err) => console.error("Polling error:", err));
      }
    }, 10000);

    return () => clearInterval(interval);
  }, [activeBoardId, showAddBoard, showNewThread, editingNote, sharingItem, projectSharing, activeThreadForNote, isPending, threadsQuery]);

  // Project iNotes: open the "Share to project" dialog for a card.
  const openProjectSharing = (note: BoardNoteData) => {
    const shares = note.projectShares || [];
    setProjectSearch("");
    setProjectSharing({
      noteId: note.id,
      selected: shares.map((s) => s.projectId),
      existingNames: Object.fromEntries(shares.map((s) => [s.projectId, s.project?.name || "Project"])),
    });
  };

  const handleProjectShareSubmit = () => {
    if (!projectSharing) return;
    const formData = new FormData();
    formData.append("noteId", projectSharing.noteId);
    formData.append("projectIds", projectSharing.selected.join(","));
    startTransition(async () => {
      const res = await shareNoteToProjects({}, formData);
      if (res.message === "shared") {
        setProjectSharing(null);
        await refreshThreads();
      } else {
        alert(res.message || "Failed to share to project.");
      }
    });
  };

  // Handle Board Creation
  const handleCreateBoard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBoardName.trim()) return;

    const formData = new FormData();
    formData.append("name", newBoardName);
    formData.append("isDsm", newBoardIsDsm ? "true" : "false");

    startTransition(async () => {
      const res = await createBoard({}, formData);
      if (res.message === "created") {
        setNewBoardName("");
        setNewBoardIsDsm(false);
        setShowAddBoard(false);
        if (res.boardId) {
          localStorage.setItem("winos_active_board_id", res.boardId);
          window.location.href = `/notes?boardId=${res.boardId}`;
        } else {
          window.location.reload();
        }
      } else if (res.errors?.name) {
        alert(res.errors.name[0]);
      }
    });
  };

  // Handle Board Update (Rename)
  const handleUpdateBoard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingBoard || !editingBoard.name.trim()) return;

    const formData = new FormData();
    formData.append("boardId", editingBoard.id);
    formData.append("name", editingBoard.name.trim());

    startTransition(async () => {
      const res = await updateBoard({}, formData);
      if (res.message === "updated") {
        setEditingBoard(null);
        window.location.reload();
      } else if (res.errors?.name) {
        alert(res.errors.name[0]);
      } else {
        alert(res.message || "Failed to rename board.");
      }
    });
  };

  // Handle Thread Update (Rename List)
  const handleUpdateThread = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingThread || !editingThread.title.trim()) return;

    const formData = new FormData();
    formData.append("threadId", editingThread.id);
    formData.append("title", editingThread.title.trim());

    startTransition(async () => {
      const res = await updateThread({}, formData);
      if (res.message === "updated") {
        setEditingThread(null);
        refreshThreads();
        router.refresh();
      } else if (res.errors?.title) {
        alert(res.errors.title[0]);
      } else {
        alert(res.message || "Failed to rename list.");
      }
    });
  };

  // Handle Thread Creation
  const handleCreateThread = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!threadTitle.trim() || !activeBoardId) return;

    const formData = new FormData();
    formData.append("boardId", activeBoardId);
    formData.append("title", threadTitle);
    if (threadNoteTitle.trim()) formData.append("noteTitle", threadNoteTitle);
    formData.append("noteType", threadNoteType);
    formData.append("color", threadColor);
    // datetime-local is the viewer's local time; send it as UTC ISO so the server can't shift it.
    if (threadDeadline) formData.append("deadline", new Date(threadDeadline).toISOString());
    if (threadSharedUsers.length > 0) {
      formData.append("shareUserIds", threadSharedUsers.join(","));
    }

    if (threadNoteType === "TEXT") {
      formData.append("content", threadContent);
    } else {
      threadChecklist.forEach((item) => {
        if (item.trim()) formData.append("item", item);
      });
    }

    startTransition(async () => {
      const res = await createThread({}, formData);
      if (res.message === "created") {
        setThreadTitle("");
        setThreadNoteTitle("");
        setThreadContent("");
        setThreadChecklist([""]);
        setThreadDeadline("");
        setThreadColor("#ffffff");
        setThreadSharedUsers([]);
        setShowNewThread(false);
        await refreshThreads();
      } else if (res.errors?.title) {
        alert(res.errors.title[0]);
      } else {
        alert(res.message || "Failed to create list.");
      }
    });
  };

  // Handle Note Creation
  const handleCreateNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeThreadForNote) return;

    const formData = new FormData();
    formData.append("threadId", activeThreadForNote);
    if (noteTitle.trim()) formData.append("title", noteTitle);
    formData.append("noteType", noteNoteType);
    formData.append("color", noteColor);
    if (noteDeadline) formData.append("deadline", new Date(noteDeadline).toISOString());

    if (noteNoteType === "TEXT") {
      formData.append("content", noteContent);
    } else {
      noteChecklist.forEach((item) => {
        if (item.trim()) formData.append("item", item);
      });
    }

    startTransition(async () => {
      const res = await createBoardNote({}, formData);
      if (res.message === "created") {
        setNoteTitle("");
        setNoteContent("");
        setNoteChecklist([""]);
        setNoteDeadline("");
        setNoteColor("#ffffff");
        setActiveThreadForNote(null);
        await Promise.all([refreshThreads(), refreshHistory()]);
      } else {
        alert(res.message || "Failed to create note.");
      }
    });
  };

  // Handle Note Delete
  const handleDeleteNote = async (noteId: string) => {
    if (!confirm("Are you sure you want to delete this note?")) return;

    // Optimistic Delete
    setThreads((prevThreads) =>
      prevThreads.map((thread) => ({
        ...thread,
        notes: thread.notes.filter((note) => note.id !== noteId),
      }))
    );

    const formData = new FormData();
    formData.append("id", noteId);
    startTransition(async () => {
      const res = await deleteBoardNote({}, formData);
      if (res.message !== "deleted") alert(res.message || "Failed to delete note.");
      await Promise.all([refreshThreads(), refreshHistory()]);
    });
  };

  // Handle Delete Board
  const handleDeleteBoard = async (boardId: string) => {
    if (!confirm("Are you sure you want to delete this board and all its lists?")) return;

    const formData = new FormData();
    formData.append("boardId", boardId);
    startTransition(async () => {
      const res = await deleteBoard({}, formData);
      if (res.message !== "deleted") {
        alert(res.message || "Failed to delete board.");
        return;
      }
      const updatedBoards = boards.filter((b) => b.id !== boardId);
      setBoards(updatedBoards);
      if (activeBoardId === boardId) {
        const nextBoardId = updatedBoards[0]?.id || null;
        setActiveBoardId(nextBoardId);
        if (nextBoardId) {
          localStorage.setItem("winos_active_board_id", nextBoardId);
        } else {
          localStorage.removeItem("winos_active_board_id");
        }
      }
    });
  };

  // Handle Delete List / Thread
  const handleDeleteThread = async (threadId: string) => {
    if (!confirm("Are you sure you want to delete this list and all its notes?")) return;

    setThreads((prev) => prev.filter((t) => t.id !== threadId));

    const formData = new FormData();
    formData.append("threadId", threadId);
    startTransition(async () => {
      const res = await deleteThread({}, formData);
      if (res.message !== "deleted") alert(res.message || "Failed to delete list.");
      await refreshThreads();
    });
  };


  // Handle Share Submit
  const handleShareSubmit = async () => {
    if (!sharingItem) return;
    const formData = new FormData();

    startTransition(async () => {
      // On failure keep the dialog open so the selection isn't lost, and say why.
      if (sharingItem.type === "board") {
        formData.append("sharePermissions", JSON.stringify(shareSelection));
        formData.append("boardId", sharingItem.id);
        const res = await shareBoard({}, formData);
        if (res.message !== "shared") {
          alert(res.message || "Failed to update collaborators.");
          return;
        }
        // Refresh the page so board shares are re-fetched from the server
        window.location.reload();
      } else if (sharingItem.type === "thread") {
        formData.append("sharePermissions", JSON.stringify(shareSelection));
        formData.append("threadId", sharingItem.id);
        const res = await shareThread({}, formData);
        if (res.message !== "shared") {
          alert(res.message || "Failed to share list.");
          return;
        }
        setSharingItem(null);
        setShareSelection([]);
        await refreshThreads();
      } else {
        formData.append("shareUserIds", shareSelection.map((s) => s.userId).join(","));
        formData.append("noteId", sharingItem.id);
        const res = await shareBoardNote({}, formData);
        if (res.message !== "shared") {
          alert(res.message || "Failed to share note.");
          return;
        }
        setSharingItem(null);
        setShareSelection([]);
        await refreshThreads();
      }
    });
  };

  // Handle Checklist Item Toggle
  const handleToggleChecklistItem = async (itemId: string) => {
    // 1. Optimistic Update (Immediate feedback)
    setThreads((prevThreads) =>
      prevThreads.map((thread) => ({
        ...thread,
        notes: thread.notes.map((note) => ({
          ...note,
          checklistItems: note.checklistItems.map((item) =>
            item.id === itemId ? { ...item, checked: !item.checked } : item
          ),
        })),
      }))
    );

    // 2. Server Sync
    const formData = new FormData();
    formData.append("itemId", itemId);
    startTransition(async () => {
      await toggleBoardNoteItem({}, formData);
      await Promise.all([refreshThreads(), refreshHistory()]);
    });
  };

  const formatFallbackName = (email: string) => {
    const prefix = email.split("@")[0];
    return prefix
      .split(".")
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
      .join(" ");
  };

  const getInitials = (user: UserBasic) => {
    const displayName = user.name || formatFallbackName(user.email);
    return displayName
      .split(" ")
      .map((n) => n[0])
      .join("")
      .slice(0, 2)
      .toUpperCase();
  };

  const formatDate = (date: Date) => {
    return new Intl.DateTimeFormat("en-IN", {
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(date));
  };

  const activeBoard = boards.find((b) => b.id === activeBoardId);

  // Whether the current user has canEdit access to the active board via BoardShare
  const canEditActiveBoard = !!(
    activeBoard?.shares?.find((s) => s.userId === userId)?.canEdit
  );

  // Whether the current user can add lists to the active board (same rule as createThread)
  const canAddList = activeBoard?.ownerId === userId || isManager || canEditActiveBoard;

  // Whether the current user can rename/share/delete a list (same rule as canManageThread)
  const canManageList = (thread: ThreadData): boolean =>
    thread.authorId === userId ||
    activeBoard?.ownerId === userId ||
    (isManager &&
      (activeBoard?.type === "DSM" ||
        canEditActiveBoard ||
        thread.shares.some((s) => s.userId === userId && s.canEdit)));

  // People who see a card through its board or list share. Share Note shows them ticked and locked
  // ("via board" / "via list"): unticking them there couldn't take the card away from them.
  const inheritedCardAccess = (noteId: string): Map<string, "board" | "list"> => {
    const access = new Map<string, "board" | "list">();
    for (const s of activeBoard?.shares || []) access.set(s.userId, "board");
    const thread = threads.find((t) => t.notes.some((n) => n.id === noteId));
    for (const s of thread?.shares || []) if (!access.has(s.userId)) access.set(s.userId, "list");
    return access;
  };

  // Whether the current user can add/edit notes in a given thread
  const canEditThread = (thread: ThreadData): boolean =>
    thread.authorId === userId ||
    activeBoard?.ownerId === userId ||
    isManager ||
    canEditActiveBoard ||
    thread.shares.some((s) => s.userId === userId && s.canEdit);

  // Whether the current user can edit an existing card (content, checklist ticks). Mirrors the
  // server's canEditBoardNote: author, list author, board owner, list/board editors, and managers
  // only on DSM boards or on cards shared to a project.
  const canEditNote = (note: { id: string; authorId: string; projectShares?: unknown[] }): boolean => {
    const thread = threads.find((t) => t.notes.some((n) => n.id === note.id));
    return (
      note.authorId === userId ||
      thread?.authorId === userId ||
      activeBoard?.ownerId === userId ||
      canEditActiveBoard ||
      thread?.shares.some((s) => s.userId === userId && s.canEdit) === true ||
      (isManager && (activeBoard?.type === "DSM" || (note.projectShares?.length ?? 0) > 0))
    );
  };

  return (
    <div className="flex h-[calc(100vh-4.5rem)] w-full overflow-hidden bg-background">
      {/* ── Sub-sidebar for note boards & history ── */}
      {isSidebarOpen && (
        <aside className="w-60 bg-card flex flex-col shrink-0 select-none text-foreground my-4 ml-4 rounded-2xl border shadow-xs overflow-hidden transition-all duration-300">
          {/* Sidebar Navigation Header */}
          <div className="flex items-center justify-between px-4 py-3 border-b bg-muted/30">
            <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
              Notes Navigation
            </span>
            <button
              type="button"
              onClick={() => setIsSidebarOpen(false)}
              className="rounded p-1 hover:bg-accent text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
              title="Close Navigation"
            >
              <PanelLeftClose size={16} />
            </button>
          </div>

          {/* Quick Links Navigation */}
          <div className="flex flex-col gap-1 p-3 border-b">
            <Link
              href="/notes"
              className="flex items-center gap-2 px-3 py-1.5 rounded-md text-xs font-semibold bg-primary/10 text-primary transition-colors"
            >
              <FileText size={14} className="text-primary" />
              <span>My Notes</span>
            </Link>
            <Link
              href="/notes/shared-with-me"
              className="flex items-center gap-2 px-3 py-1.5 rounded-md text-xs font-medium text-muted-foreground hover:bg-accent hover:text-foreground transition-colors"
            >
              <Share2 size={14} />
              <span>Shared With Me</span>
            </Link>
            <Link
              href="/notes/shared-by-me"
              className="flex items-center gap-2 px-3 py-1.5 rounded-md text-xs font-medium text-muted-foreground hover:bg-accent hover:text-foreground transition-colors"
            >
              <Users size={14} />
              <span>Shared By Me</span>
            </Link>
          </div>

          {/* Boards Section */}
          <div className="flex flex-col gap-2 p-4 border-b">
            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={() => setIsBoardSectionOpen((prev) => !prev)}
                className="flex items-center gap-1.5 text-sm font-bold uppercase tracking-wider text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
              >
                {isBoardSectionOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                <span>Note Board</span>
              </button>
              {(isManager || !pageOwnerId || pageOwnerId === userId) && (
                <button
                  type="button"
                  onClick={() => setShowAddBoard((prev) => !prev)}
                  className="rounded p-1 hover:bg-accent text-muted-foreground hover:text-foreground cursor-pointer"
                  title="Add Board"
                >
                  <Plus size={16} />
                </button>
              )}
            </div>

            {isBoardSectionOpen && (
              <>
                {showAddBoard && (
                  <form onSubmit={handleCreateBoard} className="flex flex-col gap-2 mt-2">
                    <input
                      type="text"
                      value={newBoardName}
                      onChange={(e) => setNewBoardName(e.target.value)}
                      placeholder="Board Name..."
                      className="w-full rounded border bg-background px-3 py-1.5 text-sm outline-none focus:border-ring"
                      maxLength={60}
                      required
                    />
                    {/* <label className="flex items-center gap-1.5 px-0.5 text-xs text-muted-foreground cursor-pointer">
                        <input
                          type="checkbox"
                          checked={newBoardIsDsm}
                          onChange={(e) => setNewBoardIsDsm(e.target.checked)}
                          className="cursor-pointer"
                        />
                        Mark as DSM board (notes shared from here show in /dsm Workspace Notes)
                      </label> */}
                    <div className="flex justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setShowAddBoard(false);
                          setNewBoardIsDsm(false);
                        }}
                        className="rounded px-2.5 py-1 text-xs border hover:bg-accent font-medium"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={isPending}
                        className="flex items-center gap-1 rounded bg-primary text-primary-foreground px-3 py-1 text-xs font-semibold"
                      >
                        {isPending && <Loader2 size={12} className="animate-spin" />}
                        Create
                      </button>
                    </div>
                  </form>
                )}

                <div className="flex flex-col gap-0.5 mt-1 overflow-y-auto [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden max-h-60">
                  {boards.length === 0 ? (
                    <p className="text-sm text-muted-foreground/60 italic p-2">No Boards Created.</p>
                  ) : (
                    boards.map((b) => (
                      <div
                        key={b.id}
                        onClick={() => {
                          setActiveBoardId(b.id);
                          localStorage.setItem("winos_active_board_id", b.id);
                          if (typeof window !== "undefined") {
                            // Keep the current page (e.g. /notes/member/[userId]) so a reload stays on it.
                            window.history.pushState(null, "", `${window.location.pathname}?boardId=${b.id}`);
                          }
                        }}
                        className={cn(
                          "group flex items-center justify-between rounded-md px-3 py-2 text-sm font-semibold transition-colors text-left w-full cursor-pointer",
                          activeBoardId === b.id
                            ? "bg-primary/10 text-primary font-bold shadow-2xs"
                            : "text-muted-foreground hover:bg-accent hover:text-foreground"
                        )}
                      >
                        <span className="flex items-center gap-1.5 truncate pr-1">
                          <span className="truncate">{b.name}</span>
                          {b.type === "DSM" && (
                            <span className="shrink-0 rounded bg-primary/15 px-1.5 py-0.5 text-xs font-bold uppercase tracking-wide text-primary">
                              DSM
                            </span>
                          )}
                        </span>
                        <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
                          {(b.ownerId === userId || isManager) && (
                            <>
                              <button
                                type="button"
                                title="Share Board"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setCollaboratorSearch("");
                                  setSharingItem({
                                    type: "board",
                                    id: b.id,
                                    existingShares: (b.shares || []).map((s) => ({ userId: s.userId, canEdit: s.canEdit })),
                                  });
                                }}
                                className="rounded p-1 hover:bg-background/80 text-muted-foreground hover:text-primary transition-colors"
                              >
                                <Share2 size={12} />
                              </button>
                              <button
                                type="button"
                                title="Delete Board"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleDeleteBoard(b.id);
                                }}
                                className="rounded p-1 hover:bg-background/80 text-muted-foreground hover:text-destructive transition-colors"
                              >
                                <Trash2 size={12} />
                              </button>
                            </>
                          )}
                          {activeBoardId === b.id && <ChevronRight size={14} className="ml-0.5 text-primary" />}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </>
            )}
          </div>

          {/* Shared With Me Section */}
          {/* <div id="shared-with-me-section" className="flex flex-col gap-2 p-4 border-b overflow-hidden max-h-52 shrink-0">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
              <Share2 size={13} className="text-primary" />
              Shared With Me
            </span>
            {sharedNotesList.length > 0 && (
              <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-xs font-bold text-primary-foreground">
                {sharedNotesList.length}
              </span>
            )}
          </div>
          <div className="flex-1 overflow-y-auto [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden flex flex-col gap-1.5 pr-0.5">
            {sharedNotesList.length === 0 ? (
              <p className="text-xs text-muted-foreground/60 italic p-1">No shared notes.</p>
            ) : (
              sharedNotesList.map((note) => (
                <div
                  key={note.id}
                  onClick={() => {
                    setActiveBoardId(note.thread.boardId);
                    setEditingNote({
                      ...note,
                      checklistItems: note.checklistItems || [],
                      shares: note.shares || [],
                    });
                  }}
                  className="group rounded-md border p-2 bg-background hover:bg-accent/40 cursor-pointer transition-colors text-left flex flex-col gap-1 border-l-4 text-foreground relative"
                  style={{
                    backgroundColor: note.color || undefined,
                    borderLeftColor: note.color ? "rgba(0,0,0,0.15)" : "#3b82f6",
                  }}
                >
                  <div className="flex items-center justify-between gap-1">
                    <p className="text-xs font-semibold line-clamp-1 group-hover:text-primary">
                      {note.thread?.title || "Shared Note"}
                    </p>
                    <span className="text-xs font-medium text-primary bg-primary/10 px-1.5 py-0.5 rounded-full shrink-0">
                      {note.author?.name ? note.author.name.split(" ")[0] : note.author?.email?.split("@")[0]}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground line-clamp-2">
                    {note.checklistItems?.length > 0
                      ? note.checklistItems.map((c: { checked: boolean; text: string }) => (c.checked ? "☑ " : "☐ ") + c.text).join(", ")
                      : (note.content || "").replace(/<[^>]*>/g, "")}
                  </p>
                  <span className="text-xs text-muted-foreground/60">
                    Shared on {formatDate(note.createdAt)}
                  </span>
                </div>
              ))
            )}
          </div>
        </div> */}

          {/* Shared By Me Section */}
          {/* <div id="shared-by-me-section" className="flex flex-col gap-2 p-4 border-b overflow-hidden max-h-52 shrink-0">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
              <Users size={13} className="text-emerald-500" />
              Shared By Me
            </span>
            {sharedByMeList.length > 0 && (
              <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-emerald-500 px-1 text-xs font-bold text-white">
                {sharedByMeList.length}
              </span>
            )}
          </div>
          <div className="flex-1 overflow-y-auto [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden flex flex-col gap-1.5 pr-0.5">
            {sharedByMeList.length === 0 ? (
              <p className="text-xs text-muted-foreground/60 italic p-1">No notes shared by you.</p>
            ) : (
              sharedByMeList.map((note) => {
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                const recipients = Array.from(new Set([
                  ...((note.shares || []).map((s: any) => s.user?.name || s.user?.email?.split("@")[0])),
                  ...(((note.thread as any)?.shares || []).map((s: any) => s.user?.name || s.user?.email?.split("@")[0]))
                ])).filter(Boolean);

                return (
                  <div
                    key={note.id}
                    onClick={() => {
                      setActiveBoardId(note.thread.boardId);
                      setEditingNote({
                        ...note,
                        checklistItems: note.checklistItems || [],
                        shares: note.shares || [],
                      });
                    }}
                    className="group rounded-md border p-2 bg-background hover:bg-accent/40 cursor-pointer transition-colors text-left flex flex-col gap-1 border-l-4 text-foreground relative"
                    style={{
                      backgroundColor: note.color || undefined,
                      borderLeftColor: note.color ? "rgba(0,0,0,0.15)" : "#10b981",
                    }}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <p className="text-xs font-semibold line-clamp-1 group-hover:text-primary">
                        {note.thread?.title || "Shared Note"}
                      </p>
                      {recipients.length > 0 && (
                        <span className="text-xs font-medium text-emerald-700 bg-emerald-100 px-1.5 py-0.5 rounded-full shrink-0">
                          {recipients.slice(0, 2).join(", ")}{recipients.length > 2 ? ` +${recipients.length - 2}` : ''}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground line-clamp-2">
                      {note.checklistItems?.length > 0
                        ? note.checklistItems.map((c: { checked: boolean; text: string }) => (c.checked ? "☑ " : "☐ ") + c.text).join(", ")
                        : (note.content || "").replace(/<[^>]*>/g, "")}
                    </p>
                    <span className="text-xs text-muted-foreground/60">
                      {formatDate(note.updatedAt)}
                    </span>
                  </div>
                );
              })
            )}
          </div>
        </div> */}

          {/* History Section */}
          {/* <div className="flex-1 flex flex-col p-4 overflow-hidden">
            <span className="text-sm font-bold uppercase tracking-wider text-muted-foreground mb-3 block">
              Note History
            </span>
            <div className="flex-1 overflow-y-auto [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden flex flex-col gap-2">
              {historyList.length === 0 ? (
                <p className="text-sm text-muted-foreground/60 italic">No notes found.</p>
              ) : (
                historyList.map((note) => (
                  <div
                    key={note.id}
                    onClick={() => {
                      // Navigate to board or open note edit dialog
                      setActiveBoardId(note.thread.boardId);
                      setEditingNote({
                        ...note,
                        checklistItems: note.checklistItems || [],
                        shares: note.shares || [],
                      });
                    }}
                    className="group rounded-md border p-2.5 bg-background hover:bg-accent/40 cursor-pointer transition-colors text-left flex flex-col justify-between h-28 shrink-0 border-l-4 text-foreground overflow-hidden"
                    style={{
                      backgroundColor: note.color || undefined,
                      borderLeftColor: note.color ? "rgba(0,0,0,0.15)" : "#e2e8f0",
                    }}
                  >
                    <div className="flex-1 overflow-hidden min-h-0 flex flex-col gap-0.5">
                      {note.thread?.board?.name && (
                        <p className="text-xs font-bold uppercase tracking-wider text-primary/80 line-clamp-1 shrink-0">
                          {note.thread.board.name}
                        </p>
                      )}
                      <p className="text-sm font-bold line-clamp-1 group-hover:text-primary shrink-0">
                        {note.title || note.thread?.title || "Untitled Note"}
                      </p>
                      {note.checklistItems && note.checklistItems.length > 0 ? (
                        <div className="flex flex-col gap-0.5 my-0.5 overflow-hidden">
                          {note.checklistItems.slice(0, 2).map((item: { id?: string; checked: boolean; text: string }, idx: number) => (
                            <div key={item.id || idx} className="flex items-center gap-1.5 text-xs text-muted-foreground truncate">
                              <span className={cn("text-xs shrink-0", item.checked ? "text-primary font-bold" : "text-muted-foreground/60")}>
                                {item.checked ? "☑" : "☐"}
                              </span>
                              <span className={cn("truncate leading-tight", item.checked && "line-through text-muted-foreground/60")}>
                                {toTitleText(item.text)}
                              </span>
                            </div>
                          ))}
                          {note.checklistItems.length > 2 && (
                            <span className="text-xs text-muted-foreground/60 italic pl-0.5 shrink-0">
                              +{note.checklistItems.length - 2} more items
                            </span>
                          )}
                        </div>
                      ) : (
                        <p className="text-xs text-muted-foreground line-clamp-2 leading-tight">
                          {(note.content || "").replace(/<[^>]*>/g, "")}
                        </p>
                      )}
                    </div>
                    <span className="text-xs text-muted-foreground/60 shrink-0 mt-auto">
                      {formatDate(note.updatedAt)}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div> */}
        </aside>
      )}

      {/* ── Main Board Workspace ── */}
      <main
        className="flex-1 flex flex-col overflow-hidden m-4 rounded-2xl border shadow-md relative"
        style={{
          backgroundImage: "url('https://thephotoargus.com/wp-content/uploads/2019/09/SunsetHtin.jpg')",
          backgroundSize: "cover",
          backgroundPosition: "center",
        }}
      >
        {/* Header */}
        <div className="border-b border-white/10 px-6 py-4 flex items-center justify-between shrink-0 bg-black/35 backdrop-blur-sm text-white rounded-t-2xl">
          <div className="flex items-center gap-3">
            {!isSidebarOpen && (
              <button
                type="button"
                onClick={() => setIsSidebarOpen(true)}
                className="flex items-center gap-1.5 rounded-md bg-white/10 px-3 py-1.5 text-xs font-semibold text-white shadow hover:bg-white/20 transition-colors border border-white/15 cursor-pointer"
                title="Open Navigation"
              >
                <PanelLeftOpen size={15} />
                {/* <span>Open Navigation</span> */}
              </button>
            )}
            <h1 className="text-base font-bold text-white">
              {activeBoard ? activeBoard.name : "iNotes"}
            </h1>
          </div>
          {activeBoardId && activeBoard && canAddList && (
            <div className="flex items-center gap-2">
              {/* Collaborator avatar stack */}
              {activeBoard.shares && activeBoard.shares.length > 0 && (
                <div className="flex items-center">
                  {activeBoard.shares.slice(0, 4).map((s, i) => {
                    const displayName = s.user?.name || s.user?.email?.split("@")[0] || "?";
                    const initials = displayName.split(" ").map((n: string) => n[0]).join("").slice(0, 2).toUpperCase();
                    return (
                      <span key={s.userId} className="-ml-2 first:ml-0 inline-flex" style={{ zIndex: 10 - i }}>
                        <UserAvatar
                          userId={s.userId}
                          name={s.user?.name}
                          email={s.user?.email}
                          image={s.user?.image}
                          title={displayName}
                          className="w-7 h-7 border-2 border-white/30 bg-primary text-xs font-bold text-white shadow"
                        >
                          {initials}
                        </UserAvatar>
                      </span>
                    );
                  })}
                  {activeBoard.shares.length > 4 && (
                    <div className="w-7 h-7 rounded-full border-2 border-white/30 bg-white/20 flex items-center justify-center text-xs font-bold text-white -ml-2 shadow">
                      +{activeBoard.shares.length - 4}
                    </div>
                  )}
                </div>
              )}
              {/* Owner / manager only: board editors just get "New List" */}
              {(activeBoard.ownerId === userId || isManager) && (
              <>
              <button
                type="button"
                title="Edit Board"
                onClick={() => setEditingBoard({ id: activeBoard.id, name: activeBoard.name })}
                className="flex items-center gap-1.5 rounded-md bg-white/10 px-3 py-1.5 text-xs font-semibold text-white shadow hover:bg-white/20 transition-colors border border-white/15 cursor-pointer"
              >
                <Pencil size={13} />
                Edit Board
              </button>
              <button
                type="button"
                title="Manage Collaborators"
                onClick={() => {
                  setCollaboratorSearch("");
                  setSharingItem({
                    type: "board",
                    id: activeBoard.id,
                    existingShares: (activeBoard.shares || []).map((s) => ({ userId: s.userId, canEdit: s.canEdit })),
                  });
                }}
                className="flex items-center gap-1.5 rounded-md bg-white/10 px-3 py-1.5 text-xs font-semibold text-white shadow hover:bg-white/20 transition-colors border border-white/15 cursor-pointer"
              >
                <Users size={13} />
                Collaborators
              </button>
              <button
                type="button"
                title="Delete Board"
                onClick={() => handleDeleteBoard(activeBoard.id)}
                className="flex items-center gap-1.5 rounded-md bg-red-500/20 text-red-100 border border-red-400/30 px-3 py-1.5 text-xs font-semibold shadow hover:bg-red-500/30 transition-colors cursor-pointer"
              >
                <Trash2 size={13} />
                Delete Board
              </button>
              </>
              )}
              <button
                onClick={() => setShowNewThread(true)}
                className="flex items-center gap-1.5 rounded-md bg-primary px-3.5 py-1.5 text-xs font-semibold text-primary-foreground shadow hover:opacity-90 transition-opacity cursor-pointer"
              >
                <Plus size={14} />
                New List
              </button>
            </div>
          )}
        </div>

        {/* Content columns */}
        {loadingThreads ? (
          <div className="flex-1 flex items-center text-white justify-center text-sm text-muted-foreground">
            Loading Workspace Lists...
          </div>
        ) : threads.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center p-6 text-center bg-transparent backdrop-blur-xl">
            <h2 className="text-sm font-semibold text-foreground text-white">
              Your Board is a Fresh Start
            </h2>
            {activeBoardId && canAddList && (
              <button
                onClick={() => setShowNewThread(true)}
                className="mt-4 flex items-center gap-1.5 rounded-md bg-primary px-3.5 py-1.5 text-xs font-medium text-primary-foreground shadow hover:opacity-95"
              >
                <Plus size={14} />
                New List
              </button>
            )}
          </div>
        ) : (
          <div
            ref={boardRef}
            onMouseDown={handleMouseDown}
            onMouseLeave={handleMouseLeave}
            onMouseUp={handleMouseUp}
            onMouseMove={handleMouseMove}
            className="flex-1 flex items-start gap-5 overflow-x-auto p-6 cursor-grab active:cursor-grabbing select-none [scrollbar-width:thin]"
          >
            {threads.map((thread) => (
              <div
                key={thread.id}
                draggable
                onDragStart={(e) => handleDragThreadStart(e, thread.id)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => handleDrop(e, thread.id)}
                className="w-80 shrink-0 rounded-2xl border border-white/10 bg-black/40 backdrop-blur-md shadow-lg flex flex-col max-h-full"
              >
                {/* Thread Header */}
                <div className="flex items-center justify-between p-3.5 border-b border-white/10 shrink-0">
                  <div className="flex flex-col gap-0.5">
                    <span className="text-sm font-bold text-white">
                      {thread.title}
                    </span>
                  </div>
                  <div className="flex items-center gap-1">
                    {/* List author, board owner or a manager who may edit it: edit/share/delete list */}
                    {canManageList(thread) && (
                      <>
                        <button
                          type="button"
                          title="Edit List"
                          onClick={() => setEditingThread({ id: thread.id, title: thread.title })}
                          className="rounded p-1 hover:bg-white/10 text-white/70 hover:text-white transition-colors cursor-pointer"
                        >
                          <Pencil size={12} />
                        </button>
                        <button
                          type="button"
                          title="Share List"
                          onClick={() =>
                            setSharingItem({
                              type: "thread",
                              id: thread.id,
                              existingShares: thread.shares.map((s) => ({ userId: s.userId, canEdit: s.canEdit })),
                            })
                          }
                          className="rounded p-1 hover:bg-white/10 text-white/70 hover:text-white transition-colors cursor-pointer"
                        >
                          <Share2 size={12} />
                        </button>
                        <button
                          type="button"
                          title="Delete List"
                          onClick={() => handleDeleteThread(thread.id)}
                          className="rounded p-1 hover:bg-white/10 text-white/70 hover:text-red-300 transition-colors cursor-pointer"
                        >
                          <Trash2 size={12} />
                        </button>
                      </>
                    )}
                    {/* Add Note — visible to owner AND collaborators with canEdit */}
                    {canEditThread(thread) && (
                      <button
                        type="button"
                        title="Add Note"
                        onClick={() => setActiveThreadForNote(thread.id)}
                        className="rounded p-1 hover:bg-white/10 text-white/70 hover:text-white transition-colors cursor-pointer"
                      >
                        <Plus size={13} />
                      </button>
                    )}
                  </div>
                </div>

                {/* Notes Container */}
                <div className="flex-1 overflow-y-auto p-3.5 flex flex-col gap-3.5 min-h-[100px] [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
                  {thread.notes.length === 0 ? (
                    <div className="text-center py-6 text-xs text-white/90 font-medium border border-dashed border-white/20 rounded-lg">
                      No Cards. Click + To Add.
                    </div>
                  ) : (
                    thread.notes.map((note) => {
                      const cardBg = getCardBg(note.color);
                      // Card actions, matching the server rules: editors may share the card with
                      // people and to a project; the author / list author / board owner may delete.
                      const canEditCard = canEditNote(note);
                      const canDeleteCard =
                        note.authorId === userId || thread.authorId === userId || activeBoard?.ownerId === userId;
                      const canShareToProject =
                        canEditCard && (shareableProjects.length > 0 || (note.projectShares?.length ?? 0) > 0);

                      return (
                        <div
                          key={note.id}
                          draggable
                          onDragStart={(e) => handleDragCardStart(e, note.id, thread.id)}
                          onDragOver={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                          }}
                          onDrop={(e) => handleDrop(e, thread.id)}
                          onClick={() =>
                            setEditingNote({
                              ...note,
                              checklistItems: note.checklistItems || [],
                              shares: note.shares || [],
                            })
                          }
                          className="rounded-xl border border-slate-200/60 dark:border-slate-800/80 p-3.5 shadow-xs relative flex flex-col justify-between cursor-grab active:cursor-grabbing hover:shadow-md backdrop-blur-md transition-all duration-200 hover:-translate-y-0.5 group border-l-4 min-h-[100px] max-h-[220px] shrink-0 overflow-hidden bg-[var(--card-bg-light)] dark:bg-[var(--card-bg-dark)] text-slate-900 dark:text-slate-100"
                          style={{
                            ["--card-bg-light" as string]: cardBg.light,
                            ["--card-bg-dark" as string]: cardBg.dark,
                            borderLeftColor: cardBg.border,
                          }}
                        >
                          {/* Note Card Top Header (Title + Actions Pill) */}
                          <div className="flex items-start justify-between gap-2 shrink-0 mb-2">
                            <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100 line-clamp-2 leading-snug tracking-tight pr-1">
                              {note.title || "Untitled Note"}
                            </h4>
                            {(canEditCard || canDeleteCard) && (
                              <div className="flex items-center gap-1.5 bg-slate-900/10 dark:bg-slate-100/10 backdrop-blur-md px-2 py-1 rounded-xl shadow-2xs border border-slate-900/10 dark:border-slate-100/10 shrink-0">
                                {canShareToProject && (
                                  <button
                                    type="button"
                                    title="Share to Project"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      openProjectSharing(note);
                                    }}
                                    className="rounded p-0.5 hover:bg-slate-900/10 dark:hover:bg-slate-100/20 text-slate-600 dark:text-slate-300 hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors cursor-pointer"
                                  >
                                    <FolderKanban size={13} />
                                  </button>
                                )}
                                {canEditCard && (
                                <button
                                  type="button"
                                  title="Share Note"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    // People on the list / board are shown locked ("via list"),
                                    // not as removable card shares — see inheritedCardAccess.
                                    const inherited = inheritedCardAccess(note.id);
                                    setSharingItem({
                                      type: "note",
                                      id: note.id,
                                      existingShares: note.shares
                                        .filter((s) => !inherited.has(s.userId))
                                        .map((s) => ({ userId: s.userId, canEdit: false })),
                                    });
                                  }}
                                  className="rounded p-0.5 hover:bg-slate-900/10 dark:hover:bg-slate-100/20 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 transition-colors cursor-pointer"
                                >
                                  <Share2 size={13} />
                                </button>
                                )}
                                {canDeleteCard && (
                                <button
                                  type="button"
                                  title="Delete Note"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleDeleteNote(note.id);
                                  }}
                                  className="rounded p-0.5 hover:bg-red-500/10 text-red-500 hover:text-red-600 transition-colors cursor-pointer"
                                >
                                  <Trash2 size={13} />
                                </button>
                                )}
                              </div>
                            )}
                          </div>

                          {/* Note Content (Text preview) */}
                          <div className="flex-1 overflow-hidden min-h-0 flex flex-col gap-2">
                            {note.content && (
                              <div
                                className={cn(
                                  "html-content text-xs text-slate-800 dark:text-slate-200 leading-relaxed overflow-hidden select-none",
                                  !note.content.includes("<table") && "line-clamp-3"
                                )}
                                dangerouslySetInnerHTML={{ __html: note.content }}
                              />
                            )}

                            {/* Checklist items list matching exact screenshot design */}
                            {note.checklistItems.length > 0 && (
                              <div className="flex flex-col gap-1.5 mt-1 border-t border-slate-900/10 dark:border-slate-100/10 pt-2 overflow-hidden">
                                {note.checklistItems.slice(0, 3).map((item) => (
                                  <div
                                    key={item.id}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      if (canEditNote(note)) {
                                        handleToggleChecklistItem(item.id);
                                      }
                                    }}
                                    className={cn(
                                      "flex items-center gap-2 rounded px-1 py-0.5 transition-colors",
                                      canEditNote(note) ?"hover:bg-slate-900/5 dark:hover:bg-slate-100/10 cursor-pointer" : "cursor-default opacity-85"
                                    )}
                                  >
                                    <button type="button" className="shrink-0">
                                      {item.checked ? (
                                        <CheckSquare size={14} className="text-primary" />
                                      ) : (
                                        <Square size={14} className="text-slate-500 dark:text-slate-400" />
                                      )}
                                    </button>
                                    <span
                                      className={cn(
                                        "text-xs leading-tight select-none truncate font-medium",
                                        item.checked ? "text-slate-500 dark:text-slate-400 line-through font-normal" : "text-slate-900 dark:text-slate-100 font-semibold"
                                      )}
                                    >
                                      {toTitleText(item.text)}
                                    </span>
                                  </div>
                                ))}
                                {note.checklistItems.length > 3 && (
                                  <span className="text-xs text-slate-600 dark:text-slate-400 font-medium pl-1 pt-0.5">
                                    +{note.checklistItems.length - 3} more items
                                  </span>
                                )}
                              </div>
                            )}
                          </div>

                          {/* Project iNotes indicator */}
                          {(note.projectShares?.length ?? 0) > 0 && (
                            <div
                              title={`Shared to: ${note.projectShares!.map((s) => s.project?.name || "Project").join(", ")}`}
                              className="flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-300 mt-1 font-medium bg-emerald-500/15 px-2 py-0.5 rounded-full w-fit max-w-full shrink-0"
                            >
                              <FolderKanban size={11} className="shrink-0" />
                              <span className="truncate">
                                {shortProjectName(note.projectShares![0].project?.name) || "Project"}
                                {note.projectShares!.length > 1 ? ` +${note.projectShares!.length - 1}` : ""}
                              </span>
                            </div>
                          )}

                          {/* Deadline Indicator */}
                          {note.deadline && (
                            <div className="flex items-center gap-1 text-xs text-amber-700 dark:text-amber-300 mt-1 font-medium bg-amber-500/15 px-2 py-0.5 rounded-full w-fit shrink-0">
                              <Calendar size={11} />
                              <span>Due {new Date(note.deadline).toLocaleDateString()}</span>
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </main>

      {/* ── Modals / Overlays ── */}

      {/* 1. Share Dialog Overlay */}
      {sharingItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs">
          {/* ── Board Collaborator Panel ── */}
          {sharingItem.type === "board" ? (
            <div className="w-[420px] rounded-2xl bg-card border shadow-2xl flex flex-col gap-0 animate-in fade-in zoom-in-95 duration-150 overflow-hidden">
              {/* Header */}
              <div className="flex items-center justify-between px-5 py-4 border-b bg-gradient-to-r from-primary/10 to-transparent">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-lg bg-primary/15 flex items-center justify-center">
                    <Users size={16} className="text-primary" />
                  </div>
                  <div>
                    <p className="text-sm font-bold text-foreground">Collaborator Board</p>
                    <p className="text-xs text-muted-foreground">{shareSelection.length} collaborator{shareSelection.length !== 1 ? "s" : ""}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => { setSharingItem(null); setShareSelection([]); setCollaboratorSearch(""); }}
                  className="rounded-lg p-1.5 hover:bg-accent text-muted-foreground hover:text-foreground transition-colors"
                >
                  <X size={16} />
                </button>
              </div>

              {/* Owner row */}
              {(() => {
                const owner = allUsers.find((u) => u.id === (boards.find((b) => b.id === sharingItem.id)?.ownerId));
                const ownerName = owner ? (owner.name || formatFallbackName(owner.email)) : "Board Owner";
                const ownerInitials = ownerName.split(" ").map((n: string) => n[0]).join("").slice(0, 2).toUpperCase();
                return (
                  <div className="flex items-center gap-3 px-5 py-3 border-b bg-muted/30">
                    <UserAvatar
                      userId={owner?.id}
                      name={owner?.name}
                      email={owner?.email}
                      image={owner?.image}
                      title=""
                      className="w-8 h-8 bg-primary text-xs font-bold text-white ring-2 ring-primary/30"
                    >
                      {ownerInitials}
                    </UserAvatar>
                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-bold text-foreground truncate">
                        {owner ? <UserName userId={owner.id} name={owner.name} email={owner.email}>{ownerName}</UserName> : ownerName}
                      </p>
                      <p className="text-xs text-muted-foreground/70 truncate">{owner?.title || owner?.email}</p>
                    </div>
                    <span className="text-xs font-bold uppercase tracking-wider bg-primary/15 text-primary px-2 py-0.5 rounded-full shrink-0">Owner</span>
                  </div>
                );
              })()}

              {/* Current collaborators list */}
              <div className="flex flex-col max-h-44 overflow-y-auto divide-y divide-border/50">
                {shareSelection.length === 0 ? (
                  <p className="text-xs text-muted-foreground/60 italic text-center py-4">No collaborators yet. Add people below.</p>
                ) : (
                  shareSelection.map((s) => {
                    // The picker only lists active team members; someone deactivated since being
                    // added still shows here (from the board's own share list) so they can be removed.
                    const u =
                      allUsers.find((u) => u.id === s.userId) ??
                      boards.find((b) => b.id === sharingItem.id)?.shares?.find((bs) => bs.userId === s.userId)?.user;
                    if (!u) return null;
                    const displayName = u.name || formatFallbackName(u.email);
                    const initials = displayName.split(" ").map((n: string) => n[0]).join("").slice(0, 2).toUpperCase();
                    return (
                      <div key={s.userId} className="flex items-center gap-3 px-5 py-2.5 hover:bg-accent/40 transition-colors">
                        <UserAvatar
                          userId={u.id}
                          name={u.name}
                          email={u.email}
                          image={u.image}
                          title=""
                          className="w-8 h-8 bg-muted text-xs font-semibold text-foreground"
                        >
                          {initials}
                        </UserAvatar>
                        <div className="flex-1 min-w-0">
                          <p className="text-xs font-semibold text-foreground truncate">
                            <UserName userId={u.id} name={u.name} email={u.email}>{displayName}</UserName>
                          </p>
                          <p className="text-xs text-muted-foreground/70 truncate">{u.title || u.email}</p>
                        </div>
                        {/* Can Edit toggle */}
                        <button
                          type="button"
                          title={s.canEdit ? "Can edit — click to restrict" : "View only — click to allow editing"}
                          onClick={() =>
                            setShareSelection(
                              shareSelection.map((sel) =>
                                sel.userId === s.userId ? { ...sel, canEdit: !sel.canEdit } : sel
                              )
                            )
                          }
                          className={cn(
                            "flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-bold border transition-all shrink-0",
                            s.canEdit
                              ? "bg-primary/15 text-primary border-primary/30"
                              : "bg-muted text-muted-foreground border-border hover:border-primary/30 hover:text-primary"
                          )}
                        >
                          <Pencil size={10} />
                          {s.canEdit ? "Can Edit" : "View Only"}
                        </button>
                        {/* Remove */}
                        <button
                          type="button"
                          title="Remove collaborator"
                          onClick={() => setShareSelection(shareSelection.filter((sel) => sel.userId !== s.userId))}
                          className="rounded p-1 text-muted-foreground/50 hover:text-destructive hover:bg-destructive/10 transition-colors shrink-0"
                        >
                          <X size={13} />
                        </button>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Add people section */}
              <div className="border-t px-5 py-3 flex flex-col gap-2 bg-muted/20">
                <label className="text-xs font-bold text-muted-foreground uppercase tracking-wider">Add People</label>
                <input
                  type="text"
                  value={collaboratorSearch}
                  onChange={(e) => setCollaboratorSearch(e.target.value)}
                  placeholder="Search by name or email..."
                  className="rounded-lg border bg-background px-3 py-1.5 text-xs outline-none focus:border-ring focus:ring-1 focus:ring-ring/30"
                />
                <div className="flex flex-col gap-0.5 max-h-32 overflow-y-auto">
                  {allUsers
                    .filter((u) => {
                      if (u.id === userId) return false;
                      if (u.id === boards.find((b) => b.id === sharingItem.id)?.ownerId) return false;
                      if (shareSelection.some((s) => s.userId === u.id)) return false;
                      const q = collaboratorSearch.toLowerCase();
                      if (!q) return true;
                      return (
                        (u.name || "").toLowerCase().includes(q) ||
                        u.email.toLowerCase().includes(q)
                      );
                    })
                    .slice(0, 8)
                    .map((u) => {
                      const displayName = u.name || formatFallbackName(u.email);
                      const initials = displayName.split(" ").map((n: string) => n[0]).join("").slice(0, 2).toUpperCase();
                      return (
                        <button
                          key={u.id}
                          type="button"
                          onClick={() => {
                            setShareSelection([...shareSelection, { userId: u.id, canEdit: false }]);
                            setCollaboratorSearch("");
                          }}
                          className="flex items-center gap-2.5 px-2.5 py-2 rounded-lg hover:bg-accent transition-colors text-left w-full"
                        >
                          <div className="w-7 h-7 rounded-full bg-muted flex items-center justify-center text-xs font-semibold text-foreground shrink-0">
                            {u.image ? <img src={u.image} alt={initials} className="w-full h-full rounded-full object-cover" /> : initials}
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className="text-xs font-semibold text-foreground truncate">{displayName}</p>
                            <p className="text-xs text-muted-foreground/70 truncate">{u.title || u.email}</p>
                          </div>
                          <span className="text-xs text-primary font-bold shrink-0">+ Add</span>
                        </button>
                      );
                    })}
                  {allUsers.filter((u) => {
                    if (u.id === userId) return false;
                    if (u.id === boards.find((b) => b.id === sharingItem.id)?.ownerId) return false;
                    if (shareSelection.some((s) => s.userId === u.id)) return false;
                    const q = collaboratorSearch.toLowerCase();
                    if (!q) return true;
                    return (u.name || "").toLowerCase().includes(q) || u.email.toLowerCase().includes(q);
                  }).length === 0 && collaboratorSearch && (
                    <p className="text-xs text-muted-foreground/60 italic text-center py-2">No members found.</p>
                  )}
                </div>
              </div>

              {/* Footer actions */}
              <div className="flex justify-between items-center px-5 py-3 border-t bg-muted/10">
                <button
                  type="button"
                  onClick={() => { setSharingItem(null); setShareSelection([]); setCollaboratorSearch(""); }}
                  className="rounded-lg border px-4 py-1.5 text-xs hover:bg-accent font-semibold transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleShareSubmit}
                  disabled={isPending}
                  className="rounded-lg bg-primary text-primary-foreground px-5 py-1.5 text-xs font-bold shadow hover:opacity-90 disabled:opacity-50 flex items-center gap-1.5 transition-opacity"
                >
                  <Users size={12} />
                  Save Collaborators
                </button>
              </div>
            </div>
          ) : (
            /* ── Generic Share Panel for Thread / Note ── */
            <div className="w-80 rounded-xl bg-card border p-5 shadow-lg flex flex-col gap-4 animate-in fade-in zoom-in-95 duration-100">
              <div className="flex items-center justify-between border-b pb-2">
                <span className="text-xs font-bold text-foreground flex items-center gap-1.5">
                  <Users size={14} />
                  Share {sharingItem.type === "thread" ? "List" : "Note"}
                </span>
                <button
                  type="button"
                  onClick={() => { setSharingItem(null); setShareSelection([]); }}
                  className="text-muted-foreground hover:text-foreground"
                >
                  <X size={14} />
                </button>
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-bold text-muted-foreground uppercase tracking-wider">
                  Select Members
                </label>
                <div className="relative">
                  <Search size={12} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
                  <input
                    type="text"
                    value={collaboratorSearch}
                    onChange={(e) => setCollaboratorSearch(e.target.value)}
                    placeholder="Search members by name or email..."
                    autoFocus
                    className="w-full rounded-md border bg-background py-1.5 pl-7 pr-7 text-xs outline-none focus:border-ring focus:ring-1 focus:ring-ring/30"
                  />
                  {collaboratorSearch && (
                    <button
                      type="button"
                      onClick={() => setCollaboratorSearch("")}
                      title="Clear search"
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                    >
                      <X size={12} />
                    </button>
                  )}
                </div>
                <div className="flex flex-col gap-1 max-h-48 overflow-y-auto border rounded p-2">
                  {(() => {
                    const q = collaboratorSearch.trim().toLowerCase();
                    const matches = allUsers.filter(
                      (u) =>
                        u.id !== userId &&
                        (!q || (u.name || "").toLowerCase().includes(q) || u.email.toLowerCase().includes(q))
                    );
                    return matches.length === 0 ? (
                      <p className="py-2 text-center text-xs italic text-muted-foreground/60">No members found.</p>
                    ) : null;
                  })()}
                  {/* Still shared with someone who is no longer an active team member: let it be removed. */}
                  {shareSelection
                    .filter((s) => !allUsers.some((u) => u.id === s.userId))
                    .map((s) => (
                      <div
                        key={s.userId}
                        className="flex items-center justify-between gap-2 py-1 px-1.5 rounded text-xs font-medium"
                      >
                        <span className="flex items-center gap-2 italic text-muted-foreground">
                          <CheckSquare size={13} className="shrink-0" />
                          Inactive user
                        </span>
                        <button
                          type="button"
                          title="Stop sharing with this user"
                          onClick={() => setShareSelection(shareSelection.filter((sel) => sel.userId !== s.userId))}
                          className="rounded p-0.5 text-muted-foreground hover:text-destructive"
                        >
                          <X size={12} />
                        </button>
                      </div>
                    ))}
                  {allUsers
                    .filter((u) => {
                      if (u.id === userId) return false;
                      const q = collaboratorSearch.trim().toLowerCase();
                      return !q || (u.name || "").toLowerCase().includes(q) || u.email.toLowerCase().includes(q);
                    })
                    .map((u) => {
                      const entry = shareSelection.find((s) => s.userId === u.id);
                      // Share Note: list / board collaborators already see the card — locked.
                      const via = sharingItem?.type === "note" ? inheritedCardAccess(sharingItem.id).get(u.id) : undefined;
                      if (via) {
                        return (
                          <div
                            key={u.id}
                            title={`Sees this card through the ${via} share. Change it from the ${via}'s share settings.`}
                            className="flex items-center justify-between gap-2 py-1 px-1.5 rounded text-xs font-medium opacity-70"
                          >
                            <div className="flex items-center gap-2 text-left flex-1 min-w-0">
                              <CheckSquare size={13} className="text-muted-foreground shrink-0" />
                              <span className="truncate">{u.name || formatFallbackName(u.email)}</span>
                            </div>
                            <span className="shrink-0 text-xs text-muted-foreground">via {via}</span>
                          </div>
                        );
                      }
                      const isChecked = !!entry;
                      return (
                        <div
                          key={u.id}
                          className="flex items-center justify-between gap-2 py-1 px-1.5 rounded hover:bg-accent text-xs font-medium"
                        >
                          <button
                            type="button"
                            onClick={() => {
                              if (isChecked) {
                                setShareSelection(shareSelection.filter((s) => s.userId !== u.id));
                              } else {
                                setShareSelection([...shareSelection, { userId: u.id, canEdit: false }]);
                              }
                            }}
                            className="flex items-center gap-2 text-left flex-1 min-w-0"
                          >
                            {isChecked ? (
                              <CheckSquare size={13} className="text-primary shrink-0" />
                            ) : (
                              <Square size={13} className="text-muted-foreground/40 shrink-0" />
                            )}
                            <div className="flex flex-col min-w-0">
                              <span className="truncate">{u.name || formatFallbackName(u.email)}</span>
                              <span className="text-xs text-muted-foreground/60 font-normal leading-none mt-0.5">
                                {u.title || u.role}
                              </span>
                            </div>
                          </button>
                          {sharingItem?.type === "thread" && isChecked && (
                            <button
                              type="button"
                              title="Allow this member to edit notes in this list"
                              onClick={() =>
                                setShareSelection(
                                  shareSelection.map((s) =>
                                    s.userId === u.id ? { ...s, canEdit: !s.canEdit } : s
                                  )
                                )
                              }
                              className={cn(
                                "flex items-center gap-1 rounded px-1.5 py-0.5 text-xs font-semibold shrink-0",
                                entry?.canEdit
                                  ? "bg-primary/15 text-primary"
                                  : "text-muted-foreground/60 hover:text-foreground"
                              )}
                            >
                              <Pencil size={11} />
                              Can edit
                            </button>
                          )}
                        </div>
                      );
                    })}
                </div>
              </div>

              <div className="flex justify-end gap-2 border-t pt-3 mt-1">
                <button
                  type="button"
                  onClick={() => { setSharingItem(null); setShareSelection([]); }}
                  className="rounded-md border px-3 py-1.5 text-xs hover:bg-accent font-medium"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleShareSubmit}
                  disabled={isPending}
                  className="rounded-md bg-primary text-primary-foreground px-4 py-1.5 text-xs font-semibold shadow hover:opacity-90 disabled:opacity-50"
                >
                  Share
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 2. New Thread Overlay */}
      {showNewThread && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-xs">
          <form
            onSubmit={handleCreateThread}
            className="w-full max-w-xl rounded-xl bg-card border p-6 shadow-xl flex flex-col gap-4 animate-in fade-in zoom-in-95 duration-100"
          >
            <div className="flex items-center justify-between border-b pb-3 shrink-0">
              <span className="text-sm font-bold text-foreground">New List</span>
              <button
                type="button"
                onClick={() => setShowNewThread(false)}
                className="text-muted-foreground hover:text-foreground"
              >
                <X size={16} />
              </button>
            </div>

            <div className="flex-1 flex flex-col gap-3.5 overflow-y-auto max-h-[75vh] pr-1">
              <div className="flex flex-col gap-1">
                <label className="text-[12px] font-bold text-muted-foreground uppercase tracking-wider">
                  Title Of List
                </label>
                <input
                  type="text"
                  value={threadTitle}
                  onChange={(e) => setThreadTitle(e.target.value)}
                  placeholder="Enter Text Here..."
                  className="rounded-md border bg-background px-3 py-2 text-sm outline-none focus:border-ring"
                  maxLength={120}
                  required
                />
              </div>

              {/* <div className="flex flex-col gap-1">
                  <label className="text-xs font-bold text-muted-foreground uppercase tracking-wider">
                    Share This Note/List With
                  </label>
                  <div className="flex flex-wrap gap-1 border rounded-md p-2 bg-background/50">
                    {threadSharedUsers.length === 0 ? (
                      <span className="text-xs text-muted-foreground/60 italic p-1">
                        No One Selected (Draft / Personal)
                      </span>
                    ) : (
                      threadSharedUsers.map((id) => {
                        const userObj = allUsers.find((u) => u.id === id);
                        return (
                          <div
                            key={id}
                            className="flex items-center gap-1 bg-accent rounded-full pl-2 pr-1.5 py-0.5 text-xs text-accent-foreground font-medium"
                          >
                            <span>{userObj?.name || formatFallbackName(userObj?.email || "")}</span>
                            <button
                              type="button"
                              onClick={() =>
                                setThreadSharedUsers(threadSharedUsers.filter((u) => u !== id))
                              }
                              className="rounded-full hover:bg-black/10 text-muted-foreground"
                            >
                              <X size={10} />
                            </button>
                          </div>
                        );
                      })
                    )}
                    <select
                      onChange={(e) => {
                        const val = e.target.value;
                        if (val && !threadSharedUsers.includes(val)) {
                          setThreadSharedUsers([...threadSharedUsers, val]);
                        }
                        e.target.value = "";
                      }}
                      className="border-none bg-transparent outline-none text-xs text-primary font-semibold cursor-pointer max-w-[100px]"
                      defaultValue=""
                    >
                      <option value="" disabled>
                        + Add People
                      </option>
                      {allUsers
                        .filter((u) => u.id !== userId)
                        .map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.name || formatFallbackName(u.email)}
                          </option>
                        ))}
                    </select>
                  </div>
                </div> */}

              {/* Initial Note Workspace */}
              <div
                className="border rounded-lg p-4 flex flex-col gap-2.5"
                style={{ backgroundColor: threadColor }}
              >
                <div className="flex flex-col gap-1">
                  <label className="text-[12px] font-bold text-muted-foreground uppercase">
                    Card Title
                  </label>
                  <input
                    type="text"
                    value={threadNoteTitle}
                    onChange={(e) => setThreadNoteTitle(e.target.value)}
                    placeholder="Enter card title..."
                    className="rounded-md border bg-background px-2.5 py-1 text-xs outline-none focus:border-ring"
                    maxLength={120}
                  />
                </div>
                {/* Note Type Selector */}
                {/* <div className="flex gap-1 bg-black/5 rounded p-0.5 self-start mb-1">
                    <button
                      type="button"
                      onClick={() => setThreadNoteType("TEXT")}
                      className={cn(
                        "px-3 py-1 text-xs font-semibold rounded transition-colors",
                        threadNoteType === "TEXT"
                          ? "bg-background text-foreground shadow-xs"
                          : "text-muted-foreground hover:text-foreground"
                      )}
                    >
                      Text Note
                    </button>
                    <button
                      type="button"
                      onClick={() => setThreadNoteType("CHECKLIST")}
                      className={cn(
                        "px-3 py-1 text-xs font-semibold rounded transition-colors",
                        threadNoteType === "CHECKLIST"
                          ? "bg-background text-foreground shadow-xs"
                          : "text-muted-foreground hover:text-foreground"
                      )}
                    >
                      Checklist
                    </button>
                  </div> */}

                {threadNoteType === "TEXT" ? (
                  <div className="bg-background text-foreground rounded border text-sm max-w-full overflow-hidden">
                    <RichTextEditor
                      value={threadContent}
                      onChange={(val) => setThreadContent(val)}
                    />
                  </div>
                ) : (
                  <div className="flex flex-col gap-2">
                    {threadChecklist.map((item, idx) => (
                      <div key={idx} className="flex items-center gap-2">
                        <Square size={13} className="text-muted-foreground/50 shrink-0" />
                        <input
                          type="text"
                          value={item}
                          onChange={(e) => {
                            const newChecklist = [...threadChecklist];
                            newChecklist[idx] = e.target.value;
                            setThreadChecklist(newChecklist);
                          }}
                          placeholder={`Checklist Item ${idx + 1}`}
                          className="flex-1 bg-transparent border-none outline-none text-xs"
                        />
                        {threadChecklist.length > 1 && (
                          <button
                            type="button"
                            onClick={() =>
                              setThreadChecklist(threadChecklist.filter((_, i) => i !== idx))
                            }
                            className="text-muted-foreground hover:text-destructive"
                          >
                            <X size={12} />
                          </button>
                        )}
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={() => setThreadChecklist([...threadChecklist, ""])}
                      className="flex items-center gap-1 text-xs font-semibold text-primary self-start mt-1"
                    >
                      <Plus size={11} /> Add Item
                    </button>
                  </div>
                )}

                {/* Deadline */}
                {/* <div className="flex flex-col gap-1 border-t pt-3 mt-1.5 border-black/5">
                    <label className="text-xs font-bold text-muted-foreground uppercase">
                      Deadline (Optional)
                    </label>
                    <input
                      type="datetime-local"
                      value={threadDeadline}
                      onChange={(e) => setThreadDeadline(e.target.value)}
                      className="bg-transparent border rounded p-1 text-xs outline-none max-w-[180px]"
                    />
                  </div> */}

                {/* Color Picker */}
                <div className="flex flex-col gap-1 mt-2 border-t pt-2 border-black/5">
                  <label className="text-[12px] font-bold text-muted-foreground uppercase">
                    Card Color
                  </label>
                  <div className="flex items-center gap-1.5 mt-1">
                    {PASTEL_COLORS.map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setThreadColor(c)}
                        className={cn(
                          "h-5.5 w-5.5 rounded-full border border-black/10 shadow-xs relative transition-transform hover:scale-110",
                          threadColor === c && "ring-1 ring-primary scale-110"
                        )}
                        style={{ backgroundColor: c }}
                      />
                    ))}
                  </div>
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 border-t pt-3 mt-2 shrink-0">
              <button
                type="button"
                onClick={() => setShowNewThread(false)}
                className="rounded-md border px-4 py-2 text-xs hover:bg-accent font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isPending}
                className="flex items-center gap-1.5 rounded-md bg-primary text-primary-foreground px-5 py-2 text-xs font-semibold shadow hover:opacity-90 disabled:opacity-50"
              >
                {isPending && <Loader2 size={13} className="animate-spin" />}
                Publish
              </button>
            </div>
          </form>
        </div>
      )}

      {/* 3. Add Note inside Column Overlay */}
      {activeThreadForNote && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-xs">
          <form
            onSubmit={handleCreateNote}
            className="w-full max-w-3xl max-h-[88vh] rounded-xl bg-card border p-6 shadow-xl flex flex-col gap-4 animate-in fade-in zoom-in-95 duration-100"
          >
            <div className="flex items-center justify-between border-b pb-3 shrink-0">
              <span className="text-sm font-bold text-foreground">Add Card To Column</span>
              <button
                type="button"
                onClick={() => setActiveThreadForNote(null)}
                className="text-muted-foreground hover:text-foreground"
              >
                <X size={16} />
              </button>
            </div>

            <div className="flex-1 flex flex-col gap-3.5 overflow-y-auto max-h-[82vh] pr-1">
              <div
                className="border rounded-lg p-4 flex flex-col gap-2.5"
                style={{ backgroundColor: noteColor }}
              >
                <div className="flex flex-col gap-1">
                  <label className="text-[12px] font-bold text-muted-foreground uppercase">
                    Card Title
                  </label>
                  <input
                    type="text"
                    value={noteTitle}
                    onChange={(e) => setNoteTitle(e.target.value)}
                    placeholder="Enter card title..."
                    className="rounded-md border bg-background px-2.5 py-1 text-xs outline-none focus:border-ring"
                    maxLength={120}
                  />
                </div>
                {/* Note Type Selector */}
                {/* <div className="flex gap-1 bg-black/5 rounded p-0.5 self-start mb-1">
                    <button
                      type="button"
                      onClick={() => setNoteNoteType("TEXT")}
                      className={cn(
                        "px-3 py-1 text-xs font-semibold rounded transition-colors",
                        noteNoteType === "TEXT"
                          ? "bg-background text-foreground shadow-xs"
                          : "text-muted-foreground hover:text-foreground"
                      )}
                    >
                      Text Note
                    </button>
                    <button
                      type="button"
                      onClick={() => setNoteNoteType("CHECKLIST")}
                      className={cn(
                        "px-3 py-1 text-xs font-semibold rounded transition-colors",
                        noteNoteType === "CHECKLIST"
                          ? "bg-background text-foreground shadow-xs"
                          : "text-muted-foreground hover:text-foreground"
                      )}
                    >
                      Checklist
                    </button>
                  </div> */}

                {noteNoteType === "TEXT" ? (
                  <div className="bg-background text-foreground rounded border text-sm max-w-full overflow-hidden">
                    <RichTextEditor
                      value={noteContent}
                      onChange={(val) => setNoteContent(val)}
                    />
                  </div>
                ) : (
                  <div className="flex flex-col gap-1">
                    {noteChecklist.map((item, idx) => (
                      <div key={idx} className="flex items-center gap-2 py-0.5">
                        <Square size={13} className="text-muted-foreground/50 shrink-0" />
                        <input
                          type="text"
                          value={item}
                          onChange={(e) => {
                            const newChecklist = [...noteChecklist];
                            newChecklist[idx] = e.target.value;
                            setNoteChecklist(newChecklist);
                          }}
                          placeholder={`Checklist Item ${idx + 1}`}
                          className="flex-1 bg-transparent border-none outline-none text-xs"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setNoteChecklist(noteChecklist.filter((_, i) => i !== idx))
                          }
                          className="text-muted-foreground hover:text-destructive p-0.5 shrink-0"
                          title="Remove item"
                        >
                          <X size={12} />
                        </button>
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={() => setNoteChecklist([...noteChecklist, ""])}
                      className="flex items-center gap-1 text-xs font-semibold text-primary self-start mt-1"
                    >
                      <Plus size={11} /> Add Item
                    </button>
                  </div>
                )}

                {/* Deadline */}
                {/* <div className="flex flex-col gap-1 border-t pt-3 mt-1.5 border-black/5">
                    <label className="text-xs font-bold text-muted-foreground uppercase">
                      Deadline (Optional)
                    </label>
                    <input
                      type="datetime-local"
                      value={noteDeadline}
                      onChange={(e) => setNoteDeadline(e.target.value)}
                      className="bg-transparent border rounded p-1 text-xs outline-none max-w-[180px]"
                    />
                  </div> */}

                {/* Color Picker */}
                <div className="flex flex-col gap-1 mt-2 border-t pt-2 border-black/5">
                  <label className="text-[12px] font-bold text-muted-foreground uppercase">
                    Card Color
                  </label>
                  <div className="flex items-center gap-1.5 mt-1">
                    {PASTEL_COLORS.map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setNoteColor(c)}
                        className={cn(
                          "h-5.5 w-5.5 rounded-full border border-black/10 shadow-xs relative transition-transform hover:scale-110",
                          noteColor === c && "ring-1 ring-primary scale-110"
                        )}
                        style={{ backgroundColor: c }}
                      />
                    ))}
                  </div>
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 border-t pt-3 mt-2 shrink-0">
              <button
                type="button"
                onClick={() => setActiveThreadForNote(null)}
                className="rounded-md border px-4 py-2 text-xs hover:bg-accent font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isPending}
                className="flex items-center gap-1.5 rounded-md bg-primary text-primary-foreground px-5 py-2 text-xs font-semibold shadow hover:opacity-90 disabled:opacity-50"
              >
                {isPending && <Loader2 size={13} className="animate-spin" />}
                Save Card
              </button>
            </div>
          </form>
        </div>
      )}
      {/* Project iNotes: Share card to project(s) */}
      {projectSharing && (() => {
        const q = projectSearch.trim().toLowerCase();
        // Shareable projects plus any the card is already on (so they can still be removed).
        const options: ShareableProjectOption[] = [
          ...shareableProjects,
          ...Object.entries(projectSharing.existingNames)
            .filter(([id]) => !shareableProjects.some((p) => p.id === id))
            .map(([id, name]) => ({ id, code: null, name })),
        ];
        const visible = q
          ? options.filter((p) => `${p.code || ""} ${p.name}`.toLowerCase().includes(q))
          : options;
        const toggle = (id: string) =>
          setProjectSharing({
            ...projectSharing,
            selected: projectSharing.selected.includes(id)
              ? projectSharing.selected.filter((s) => s !== id)
              : [...projectSharing.selected, id],
          });

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-xs p-4">
            <div className="fixed inset-0" onClick={() => !isPending && setProjectSharing(null)} aria-hidden="true" />
            <div className="relative z-10 w-full max-w-md rounded-xl border bg-card p-5 shadow-xl flex flex-col gap-3 animate-in fade-in zoom-in-95 duration-100">
              <div className="flex items-start justify-between border-b pb-3">
                <div>
                  <div className="flex items-center gap-2">
                    <FolderKanban size={16} className="text-emerald-600 dark:text-emerald-400" />
                    <span className="text-sm font-bold text-foreground">Share Card to Project</span>
                  </div>
                  {/* <p className="mt-1 text-xs text-muted-foreground leading-snug">
                    Members of the selected projects can view this card in Projects → Project iNotes.
                    Only managers can edit it there.
                  </p> */}
                </div>
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() => setProjectSharing(null)}
                  className="rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  <X size={16} />
                </button>
              </div>

              <div className="flex items-center gap-2 rounded-md border bg-background px-2.5 py-1.5">
                <Search size={13} className="text-muted-foreground shrink-0" />
                <input
                  autoFocus
                  value={projectSearch}
                  onChange={(e) => setProjectSearch(e.target.value)}
                  placeholder="Search projects..."
                  className="w-full bg-transparent text-xs outline-none"
                />
              </div>

              <div className="flex max-h-64 flex-col gap-0.5 overflow-y-auto">
                {visible.length === 0 ? (
                  <p className="p-3 text-center text-xs italic text-muted-foreground">No projects found.</p>
                ) : (
                  visible.map((p) => {
                    const checked = projectSharing.selected.includes(p.id);
                    return (
                      <label
                        key={p.id}
                        className={cn(
                          "flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-2 text-xs transition-colors hover:bg-accent",
                          checked && "bg-emerald-500/10"
                        )}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggle(p.id)}
                          className="cursor-pointer"
                        />
                        {p.code && <span className="font-mono text-xs text-muted-foreground">{p.code}</span>}
                        <span className="truncate font-medium text-foreground" title={p.name}>
                          {shortProjectName(p.name)}
                        </span>
                      </label>
                    );
                  })
                )}
              </div>

              <div className="flex items-center justify-between border-t pt-3">
                <span className="text-xs text-muted-foreground">
                  {projectSharing.selected.length} selected
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={isPending}
                    onClick={() => setProjectSharing(null)}
                    className="rounded-md border px-3 py-1.5 text-xs font-medium hover:bg-accent"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={isPending}
                    onClick={handleProjectShareSubmit}
                    className="flex items-center gap-1 rounded-md bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground hover:opacity-90"
                  >
                    {isPending && <Loader2 size={12} className="animate-spin" />}
                    Save
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* 4. Edit Note Dialog Overlay */}
      {editingNote && (
        <EditNoteModal
          note={editingNote}
          onNoteChange={setEditingNote}
          canEdit={canEditNote(editingNote)}
          onClose={() => setEditingNote(null)}
          onSaved={async () => { await Promise.all([refreshThreads(), refreshHistory()]); }}
          showTimeline
        />
      )}

      {/* 5. Edit Board Dialog Overlay */}
      {editingBoard && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-xs">
          <form
            onSubmit={handleUpdateBoard}
            className="w-full max-w-md rounded-xl bg-card border p-6 shadow-xl flex flex-col gap-4 animate-in fade-in zoom-in-95 duration-100"
          >
            <div className="flex items-center justify-between border-b pb-3">
              <span className="text-sm font-bold text-foreground">Edit Board</span>
              <button
                type="button"
                onClick={() => setEditingBoard(null)}
                className="text-muted-foreground hover:text-foreground"
              >
                <X size={16} />
              </button>
            </div>

            <div className="flex flex-col gap-2">
              <label className="text-xs font-bold text-muted-foreground uppercase tracking-wider">
                Board Name
              </label>
              <input
                type="text"
                value={editingBoard.name}
                onChange={(e) => setEditingBoard({ ...editingBoard, name: e.target.value })}
                placeholder="Enter board name..."
                className="rounded-md border bg-background px-3 py-2 text-sm outline-none focus:border-ring"
                maxLength={60}
                required
              />
            </div>

            <div className="flex justify-end gap-2 border-t pt-3 mt-2">
              <button
                type="button"
                onClick={() => setEditingBoard(null)}
                className="rounded-md border px-4 py-2 text-xs hover:bg-accent font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isPending}
                className="flex items-center gap-1.5 rounded-md bg-primary text-primary-foreground px-5 py-2 text-xs font-semibold shadow hover:opacity-90 disabled:opacity-50"
              >
                {isPending && <Loader2 size={13} className="animate-spin" />}
                Save Changes
              </button>
            </div>
          </form>
        </div>
      )}

  {/* 6. Edit List (Thread) Dialog Overlay */}
      {editingThread && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-xs">
          <form
            onSubmit={handleUpdateThread}
            className="w-full max-w-md rounded-xl bg-card border p-6 shadow-xl flex flex-col gap-4 animate-in fade-in zoom-in-95 duration-100"
          >
            <div className="flex items-center justify-between border-b pb-3">
              <span className="text-sm font-bold text-foreground">Edit List</span>
              <button
                type="button"
                onClick={() => setEditingThread(null)}
                className="text-muted-foreground hover:text-foreground"
              >
                <X size={16} />
              </button>
            </div>

            <div className="flex flex-col gap-2">
              <label className="text-xs font-bold text-muted-foreground uppercase tracking-wider">
                List Title
              </label>
              <input
                type="text"
                value={editingThread.title}
                onChange={(e) => setEditingThread({ ...editingThread, title: e.target.value })}
                placeholder="Enter list title..."
                className="rounded-md border bg-background px-3 py-2 text-sm outline-none focus:border-ring"
                maxLength={120}
                required
              />
            </div>

            <div className="flex justify-end gap-2 border-t pt-3 mt-2">
              <button
                type="button"
                onClick={() => setEditingThread(null)}
                className="rounded-md border px-4 py-2 text-xs hover:bg-accent font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isPending}
                className="flex items-center gap-1.5 rounded-md bg-primary text-primary-foreground px-5 py-2 text-xs font-semibold shadow hover:opacity-90 disabled:opacity-50"
              >
                {isPending && <Loader2 size={13} className="animate-spin" />}
                Save Changes
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
