import { CyclesView } from "@/components/cycles-view";
import { Topbar } from "@/components/topbar";
import { getCycles, getWorkspace } from "@/lib/data";

/**
 * Every project's cycles in one place — what's running now, what's next, and
 * what finished. Creating and scheduling stay inside each project, since a cycle
 * belongs to one.
 */
export default async function CyclesPage() {
  const ws = await getWorkspace();
  const cycles = await getCycles(ws.id);
  return (
    <div className="flex h-full flex-col">
      <Topbar breadcrumb={[{ label: "Cycles" }]} />
      <div className="min-h-0 flex-1">
        <CyclesView cycles={cycles} />
      </div>
    </div>
  );
}
