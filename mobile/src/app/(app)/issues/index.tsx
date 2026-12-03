import { useQuery } from "@tanstack/react-query";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { View } from "react-native";

import { dueLabel } from "@/lib/format";
import type { Issue } from "@/features/issues/api";
import { QuickAdd } from "@/features/issues/quick-add";

import { Fab, Picker, Segmented } from "@/components/ui";
import { IssueList } from "@/features/issues/issue-list";
import { projectsQuery } from "@/features/workspace/api";
import { useTheme } from "@/theme";

type View2 = "open" | "mine" | "overdue" | "no-estimate" | "unassigned" | "all";

const PREDICATES: Partial<Record<View2, (i: Issue) => boolean>> = {
  overdue: (i) => dueLabel(i.dueDate)?.late === true,
  "no-estimate": (i) => i.estimate == null,
  unassigned: (i) => !i.assignee && !(i.assignees?.length),
};

/** "Tasks" — every issue in the workspace, or one project's with ?project=. */
export default function Tasks() {
  const { space } = useTheme();
  const params = useLocalSearchParams<{ project?: string }>();
  const projects = useQuery(projectsQuery).data ?? [];
  const [project, setProject] = useState<string | null>(params.project ?? null);
  const [view, setView] = useState<View2>("open");
  const [picking, setPicking] = useState(false);
  const current = projects.find((p) => p.id === project);
  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen options={{ title: current ? current.name : "Tasks" }} />
      <IssueList
        filters={{ ...(project ? { project } : {}), ...(view === "mine" ? { mine: true } : {}) }}
        hideDone={view !== "all"}
        where={PREDICATES[view]}
        header={
          <View style={{ padding: space.lg, paddingBottom: space.sm, gap: space.sm }}>
            <Segmented
              value={view === "open" ? (project ? "project" : "open") : view}
              onChange={(v) => (v === "project" ? setPicking(true) : setView(v as View2))}
              options={[
                { value: "open", label: "Open" },
                { value: "mine", label: "My open" },
                { value: "overdue", label: "Overdue" },
                { value: "no-estimate", label: "No estimate" },
                { value: "unassigned", label: "Unassigned" },
                { value: "all", label: "All" },
                { value: "project", label: current ? current.key : "Project…" },
              ]}
            />
            <QuickAdd project={project} />
          </View>
        }
      />
      <Picker
        visible={picking}
        onClose={() => setPicking(false)}
        title="Project"
        value={project ?? "__all"}
        options={[{ value: "__all", label: "All projects" }, ...projects.map((p) => ({ value: p.id, label: p.name, subtitle: p.key }))]}
        onPick={(v) => setProject(v === "__all" ? null : v)}
      />
      <Fab label="New issue" onPress={() => router.push({ pathname: "/issues/new", params: project ? { project } : {} })} />
    </View>
  );
}
