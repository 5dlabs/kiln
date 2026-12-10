import type { EnvironmentId } from "@t3tools/contracts";

import type { AppBarMenuItem } from "../../components/ui/AppBar.types";
import type { ThreadListStatusFilter } from "../../persistence/mobile-preferences";

export interface HomeListFilterMenuEnvironment {
  readonly environmentId: EnvironmentId;
  readonly label: string;
}

export interface HomeListFilterMenuProject {
  readonly key: string;
  readonly label: string;
}

export interface HomeListFilterMenuStatus {
  readonly value: ThreadListStatusFilter;
  readonly label: string;
}

export const THREAD_LIST_STATUS_FILTER_OPTIONS: ReadonlyArray<HomeListFilterMenuStatus> = [
  { value: "running", label: "Running" },
  { value: "completed", label: "Completed" },
  { value: "stopped", label: "Stopped" },
  { value: "failed", label: "Failed" },
];

export function threadListStatusFilterLabel(status: ThreadListStatusFilter): string {
  return (
    THREAD_LIST_STATUS_FILTER_OPTIONS.find((option) => option.value === status)?.label ?? status
  );
}

export function buildHomeListFilterMenuItems(props: {
  readonly environments: ReadonlyArray<HomeListFilterMenuEnvironment>;
  readonly projects: ReadonlyArray<HomeListFilterMenuProject>;
  readonly selectedEnvironmentId: EnvironmentId | null;
  readonly selectedProjectKey: string | null;
  readonly selectedStatus: ThreadListStatusFilter | null;
  readonly onEnvironmentChange: (environmentId: EnvironmentId | null) => void;
  readonly onProjectChange: (projectKey: string | null) => void;
  readonly onStatusChange: (status: ThreadListStatusFilter | null) => void;
}): AppBarMenuItem[] {
  const items: AppBarMenuItem[] = [
    {
      id: "environment",
      title: "Environment",
      items: [
        {
          id: "environment:all",
          title: "All environments",
          subtitle: "Show threads from every environment",
          selected: props.selectedEnvironmentId === null,
          onPress: () => props.onEnvironmentChange(null),
        },
        ...props.environments.map((environment) => ({
          id: `environment:${environment.environmentId}`,
          title: environment.label,
          selected: props.selectedEnvironmentId === environment.environmentId,
          onPress: () => props.onEnvironmentChange(environment.environmentId),
        })),
      ],
    },
  ];

  if (props.projects.length > 0) {
    items.push({
      id: "project",
      title: "Project",
      items: [
        {
          id: "project:all",
          title: "All projects",
          subtitle: "Show threads from every project",
          selected: props.selectedProjectKey === null,
          onPress: () => props.onProjectChange(null),
        },
        ...props.projects.map((project) => ({
          id: `project:${project.key}`,
          title: project.label,
          selected: props.selectedProjectKey === project.key,
          onPress: () => props.onProjectChange(project.key),
        })),
      ],
    });
  }

  items.push({
    id: "status",
    title: "Status",
    items: [
      {
        id: "status:all",
        title: "All statuses",
        subtitle: "Show threads in every status",
        selected: props.selectedStatus === null,
        onPress: () => props.onStatusChange(null),
      },
      ...THREAD_LIST_STATUS_FILTER_OPTIONS.map((status) => ({
        id: `status:${status.value}`,
        title: status.label,
        selected: props.selectedStatus === status.value,
        onPress: () => props.onStatusChange(status.value),
      })),
    ],
  });

  return items;
}
