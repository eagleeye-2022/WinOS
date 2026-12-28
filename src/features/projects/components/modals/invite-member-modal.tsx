"use client";

import React, { useState } from "react";
import {
  X,
  ChevronDown,
  Mail,
  MoreHorizontal,
  Maximize2,
  Search,
  Loader2,
} from "lucide-react";
import { MemberRoleTier, Project, UserType } from "../../types";
import { useSrijanAccess } from "../../permissions/use-srijan-access";
import { usePageViewState, usePageDraft, useClearPageDraft } from "@/lib/navigation/use-url-state";

export interface InviteFormSubmission {
  name: string;
  email: string;
  role: MemberRoleTier;
  projectIds: string[];
}

interface InviteMemberModalProps {
  isOpen: boolean;
  onClose: () => void;
  onInviteUser: (data: InviteFormSubmission) => Promise<void>;
  defaultUserType?: UserType;
  projects: Project[];
  portalUserCount: number;
  clientUserCount: number;
}

export function InviteMemberModal({
  isOpen,
  onClose,
  onInviteUser,
  defaultUserType = "PORTAL",
  projects,
  portalUserCount,
  clientUserCount,
}: InviteMemberModalProps) {
  // What's typed is kept as a draft (survives leaving the page and a refresh) until it's saved or the
  // form is closed.
  const canAssignRoles = Boolean(useSrijanAccess()?.canAssignRoles);
  const draft = "invite-member";
  const clearDraft = useClearPageDraft(draft);
  const close = () => {
    clearDraft();
    onClose();
  };
  const [name, setName] = usePageDraft(draft, "name", "");
  const [email, setEmail] = usePageDraft(draft, "email", "");
  const [userRole, setUserRole] = usePageDraft<MemberRoleTier | "">(draft, "userRole", 
    defaultUserType === "CLIENT" ? "TEAM_MEMBER" : ""
  );
  const [associatedProjectsOpen, setAssociatedProjectsOpen] = usePageViewState("InviteMemberModal:associatedProjectsOpen", true);
  const [projectTab, setProjectTab] = usePageDraft<"ALL" | "WORKING">(draft, "projectTab", "ALL");
  const [projectSearch, setProjectSearch] = usePageDraft(draft, "projectSearch", "");
  const [selectedProjects, setSelectedProjects] = usePageDraft<string[]>(draft, "selectedProjects", []);
  const [isSubmitting, setIsSubmitting] = useState(false);

  if (!isOpen) return null;

  const isClient = defaultUserType === "CLIENT";

  const handleToggleProject = (projectId: string) => {
    if (selectedProjects.includes(projectId)) {
      setSelectedProjects(selectedProjects.filter((id) => id !== projectId));
    } else {
      setSelectedProjects([...selectedProjects, projectId]);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !email.trim()) return;

    setIsSubmitting(true);
    try {
      await onInviteUser({
        name,
        email,
        role: isClient ? "TEAM_MEMBER" : userRole || "TEAM_MEMBER",
        projectIds: selectedProjects,
      });
      setName("");
      setEmail("");
      setUserRole(isClient ? "TEAM_MEMBER" : "");
      setSelectedProjects([]);
      close();
    } finally {
      setIsSubmitting(false);
    }
  };

  const filteredProjects = projects.filter(
    (p) =>
      p.id.toLowerCase().includes(projectSearch.toLowerCase()) ||
      p.name.toLowerCase().includes(projectSearch.toLowerCase())
  );

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-overlay backdrop-blur-xs transition-opacity duration-200">
      <div className="relative flex h-full w-full max-w-2xl flex-col bg-background shadow-2xl animate-in slide-in-from-right duration-300">
        {/* Header */}
        <div className="flex items-center justify-between border-b px-6 py-4">
          <h2 className="text-lg font-bold text-foreground">
            {isClient ? "Invite Client" : "Invite New Member"}
          </h2>
          <div className="flex items-center gap-2 text-muted-foreground">
            <button
              type="button"
              className="p-1 hover:bg-accent rounded hover:text-foreground"
              title="More Options"
            >
              <MoreHorizontal size={16} />
            </button>
            <button
              type="button"
              className="p-1 hover:bg-accent rounded hover:text-foreground"
              title="Maximize"
            >
              <Maximize2 size={14} />
            </button>
            <button
              type="button"
              onClick={close}
              className="p-1 hover:bg-accent rounded hover:text-foreground"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Form Body */}
        <form
          onSubmit={handleSubmit}
          className="flex-1 overflow-y-auto px-6 py-5 space-y-5 text-sm"
        >
          {/* Name Field */}
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-muted-foreground">
              Name <span className="text-destructive">*</span>
            </label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Full name here...."
              className="w-full rounded-md border border-input bg-background px-3 py-2 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
            />
          </div>

          {/* Email Field */}
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-muted-foreground">
              Email ID <span className="text-destructive">*</span>
            </label>
            <div className="relative">
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="hello@example.com"
                className="w-full rounded-md border border-input bg-background px-3 py-2 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary pr-9"
              />
              <Mail
                size={16}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none"
              />
            </div>
          </div>

          {/* User Role */}
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-muted-foreground">
              User Role
            </label>
            <div className="relative">
              {isClient ? (
                <div className="w-full rounded-md border border-input bg-muted/40 px-3 py-2 text-xs text-foreground">
                  Client
                </div>
              ) : (
                <>
                  <select
                    value={userRole}
                    onChange={(e) => setUserRole(e.target.value as MemberRoleTier)}
                    required
                    className="w-full rounded-md border border-input bg-background px-3 py-2 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary appearance-none cursor-pointer"
                  >
                    <option value="">Select Role</option>
                    <option value="TEAM_MEMBER">TEAM MEMBER</option>
                    {/* Only admins give roles; RM2 is set afterwards from the user's role badge. */}
                    {canAssignRoles && <option value="MANAGER">REPORTING MANAGER 1</option>}
                    {canAssignRoles && <option value="ADMIN">ADMINISTRATOR</option>}
                  </select>
                  <ChevronDown
                    size={16}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none"
                  />
                </>
              )}
            </div>
          </div>

          {/* Collapsible Associated Projects */}
          <div className="rounded-md border border-border bg-card">
            <button
              type="button"
              onClick={() =>
                setAssociatedProjectsOpen(!associatedProjectsOpen)
              }
              className="flex w-full items-center justify-between px-4 py-3 text-xs font-bold text-foreground hover:bg-accent/40 transition-colors"
            >
              <div className="flex items-center gap-2">
                <ChevronDown
                  size={16}
                  className={`text-muted-foreground transition-transform duration-200 ${
                    associatedProjectsOpen ? "" : "-rotate-90"
                  }`}
                />
                <span>Associated Projects</span>
              </div>
            </button>

            {associatedProjectsOpen && (
              <div className="border-t p-4 space-y-3">
                {/* Tabs */}
                <div className="flex gap-4 border-b pb-2 text-xs font-semibold">
                  <button
                    type="button"
                    onClick={() => setProjectTab("ALL")}
                    className={`pb-1 transition-colors ${
                      projectTab === "ALL"
                        ? "text-primary border-b-2 border-primary"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    All Projects
                  </button>
                  <button
                    type="button"
                    onClick={() => setProjectTab("WORKING")}
                    className={`pb-1 transition-colors ${
                      projectTab === "WORKING"
                        ? "text-primary border-b-2 border-primary"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    Working Projects
                  </button>
                </div>

                {/* Search Box */}
                <div className="relative">
                  <input
                    type="text"
                    value={projectSearch}
                    onChange={(e) => setProjectSearch(e.target.value)}
                    placeholder="Type to search..."
                    className="w-full rounded-md border border-input bg-background pl-8 pr-3 py-1.5 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                  />
                  <Search
                    size={14}
                    className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none"
                  />
                </div>

                {/* Projects Checkbox List */}
                <div className="max-h-48 overflow-y-auto space-y-2 border rounded-md p-3 bg-background">
                  {filteredProjects.length === 0 ? (
                    <p className="text-xs text-muted-foreground text-center py-4">
                      No projects found.
                    </p>
                  ) : (
                    filteredProjects.map((project) => (
                      <label
                        key={project.id}
                        className="flex items-center gap-2.5 text-xs text-foreground cursor-pointer hover:bg-accent/40 p-1 rounded transition-colors"
                      >
                        <input
                          type="checkbox"
                          checked={selectedProjects.includes(project.id)}
                          onChange={() => handleToggleProject(project.id)}
                          className="rounded border-input text-primary focus:ring-primary h-4 w-4"
                        />
                        <span className="font-mono text-muted-foreground text-xs">
                          {project.id}
                        </span>
                        <span className="font-medium">{project.name}</span>
                      </label>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Footer Buttons */}
          <div className="flex items-center justify-between pt-4 border-t">
            <div className="flex items-center gap-3">
              <button
                type="submit"
                disabled={isSubmitting}
                className="flex items-center gap-1.5 rounded-md bg-primary px-6 py-2 text-xs font-semibold text-primary-foreground hover:bg-primary/90 transition-colors shadow-xs disabled:opacity-50"
              >
                {isSubmitting && <Loader2 size={13} className="animate-spin" />}
                Invite
              </button>
              <button
                type="button"
                onClick={close}
                className="rounded-md border border-input bg-background px-6 py-2 text-xs font-semibold text-foreground hover:bg-accent transition-colors"
              >
                Cancel
              </button>
            </div>
            <span className="text-xs text-muted-foreground font-medium">
              {isClient ? "Client Users" : "Portal Users"}{" "}
              <span className="font-bold text-foreground">
                ({isClient ? clientUserCount : portalUserCount})
              </span>
            </span>
          </div>
        </form>
      </div>
    </div>
  );
}
