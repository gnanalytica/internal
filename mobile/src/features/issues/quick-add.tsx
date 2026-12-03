import { useState } from "react";
import { Alert } from "react-native";

import { Input } from "@/components/ui";

import { createIssue } from "./api";

/** One line above the list: type a title, press return, the task exists. */
export function QuickAdd({ project }: { project?: string | null }) {
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit() {
    const t = title.trim();
    if (!t || busy) return;
    setBusy(true);
    try {
      await createIssue({ title: t, ...(project ? { projectId: project } : {}) });
      setTitle("");
    } catch (e) {
      Alert.alert("Couldn't create the task", e instanceof Error ? e.message : "Try again.");
    } finally {
      setBusy(false);
    }
  }
  return <Input value={title} onChangeText={setTitle} placeholder="Add a task — type a title, press return" returnKeyType="done" editable={!busy} onSubmitEditing={submit} blurOnSubmit={false} />;
}
