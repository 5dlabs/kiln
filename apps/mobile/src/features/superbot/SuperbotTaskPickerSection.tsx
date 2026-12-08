import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import type { EnvironmentId } from "@t3tools/contracts";
import { useMemo, useState } from "react";
import { Pressable, TextInput, View } from "react-native";

import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ListSection } from "../../components/ui/ListSection";
import { scopedThreadKey } from "../../lib/scopedEntities";
import {
  SUPERBOT_STATUS_LABELS,
  deriveSuperbotProjectFilterOptions,
  deriveSuperbotStatusFilterOptions,
  filterSuperbotPickerThreads,
  resolveSuperbotThreadStatus,
  scopedProjectKey,
  type SuperbotPickerStatus,
} from "./superbotPickerFilters.logic";

const DEFAULT_TARGET_LIMIT = 30;

type OpenDropdown = "status" | "project" | null;

const keyFor = (thread: EnvironmentThreadShell) => scopedThreadKey(thread.environmentId, thread.id);

export interface SuperbotTaskPickerSectionProps {
  readonly watchableThreads: ReadonlyArray<EnvironmentThreadShell>;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly watchedKey: string | null;
  readonly onSelectWatchedKey: (key: string | null) => void;
  readonly environmentLabelById: ReadonlyMap<EnvironmentId, string>;
  readonly targetLimit?: number;
}

export function SuperbotTaskPickerSection(props: SuperbotTaskPickerSectionProps) {
  const {
    watchableThreads,
    projects,
    watchedKey,
    onSelectWatchedKey,
    environmentLabelById,
    targetLimit = DEFAULT_TARGET_LIMIT,
  } = props;

  const [statusFilter, setStatusFilter] = useState<SuperbotPickerStatus | null>(null);
  const [projectFilterKey, setProjectFilterKey] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [openDropdown, setOpenDropdown] = useState<OpenDropdown>(null);

  const watchedThread = useMemo(
    () =>
      watchedKey !== null
        ? (watchableThreads.find((thread) => keyFor(thread) === watchedKey) ?? null)
        : null,
    [watchableThreads, watchedKey],
  );

  const statusOptions = useMemo(
    () => deriveSuperbotStatusFilterOptions(watchableThreads, statusFilter),
    [watchableThreads, statusFilter],
  );

  const projectOptions = useMemo(
    () =>
      deriveSuperbotProjectFilterOptions({
        projects,
        threads: watchableThreads,
        environmentLabelById,
        activeProjectKey: projectFilterKey,
      }),
    [projects, watchableThreads, environmentLabelById, projectFilterKey],
  );

  const projectNameByKey = useMemo(() => {
    const map = new Map<string, string>();
    for (const option of projectOptions) {
      map.set(option.key, option.name);
    }
    return map;
  }, [projectOptions]);

  const activeProjectOption = useMemo(
    () =>
      projectFilterKey !== null
        ? (projectOptions.find((option) => option.key === projectFilterKey) ?? null)
        : null,
    [projectOptions, projectFilterKey],
  );

  const {
    threads: filteredThreads,
    hasActiveFilters,
    selectedHiddenByFilters,
  } = useMemo(
    () =>
      filterSuperbotPickerThreads({
        threads: watchableThreads,
        statusFilter,
        projectFilterKey,
        searchQuery,
        selectedKey: watchedKey,
        projectNameByKey,
        environmentLabelById,
      }),
    [
      watchableThreads,
      statusFilter,
      projectFilterKey,
      searchQuery,
      watchedKey,
      projectNameByKey,
      environmentLabelById,
    ],
  );

  const shownThreads = useMemo(() => {
    const slice = filteredThreads.slice(0, targetLimit);
    if (!hasActiveFilters && watchedThread && !slice.includes(watchedThread)) {
      return [...slice, watchedThread];
    }
    return slice;
  }, [filteredThreads, targetLimit, hasActiveFilters, watchedThread]);

  const statusButtonLabel =
    statusFilter === null ? "Status: All" : `Status: ${SUPERBOT_STATUS_LABELS[statusFilter]}`;
  const projectButtonLabel =
    projectFilterKey === null
      ? "Project: All"
      : `Project: ${activeProjectOption?.label ?? projectFilterKey}`;

  function clearAllFilters() {
    setStatusFilter(null);
    setProjectFilterKey(null);
    setSearchQuery("");
    setOpenDropdown(null);
  }

  const footerText = hasActiveFilters
    ? `Showing ${filteredThreads.length} of ${watchableThreads.length} threads matching filters.`
    : watchableThreads.length > targetLimit
      ? `Showing the ${targetLimit} highest-priority and most recent of ${watchableThreads.length} threads.`
      : "Selecting a thread shows its live progress and sets Lens-Rig's active implicit context.";

  return (
    <ListSection title="Watch Lens-Rig thread" footer={footerText}>
      <View className="gap-2 border-b border-border-subtle px-4 py-3">
        <View className="flex-row flex-wrap items-center gap-2">
          <FilterDropdownPill
            icon="line.3.horizontal.decrease"
            label={statusButtonLabel}
            active={statusFilter !== null}
            expanded={openDropdown === "status"}
            clearLabel="Clear status filter"
            onToggle={() => setOpenDropdown((current) => (current === "status" ? null : "status"))}
            onClear={
              statusFilter !== null
                ? () => {
                    setStatusFilter(null);
                    setOpenDropdown((current) => (current === "status" ? null : current));
                  }
                : null
            }
          />
          <FilterDropdownPill
            icon="folder"
            label={projectButtonLabel}
            active={projectFilterKey !== null}
            expanded={openDropdown === "project"}
            clearLabel="Clear project filter"
            onToggle={() =>
              setOpenDropdown((current) => (current === "project" ? null : "project"))
            }
            onClear={
              projectFilterKey !== null
                ? () => {
                    setProjectFilterKey(null);
                    setOpenDropdown((current) => (current === "project" ? null : current));
                  }
                : null
            }
          />
        </View>

        <View className="flex-row items-center gap-2">
          <TextInput
            accessibilityLabel="Search threads"
            className="flex-1 rounded-lg border border-border-subtle px-3 py-1.5 text-sm text-foreground"
            placeholderTextColorClassName="accent-foreground-muted"
            placeholder="Search threads…"
            value={searchQuery}
            onChangeText={setSearchQuery}
            clearButtonMode="while-editing"
            returnKeyType="search"
          />
          {searchQuery.trim().length > 0 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Clear search"
              onPress={() => setSearchQuery("")}
              className="size-8 items-center justify-center rounded-full"
            >
              <SymbolView
                name="xmark.circle.fill"
                size={18}
                tintColorClassName="accent-foreground-muted"
              />
            </Pressable>
          ) : null}
        </View>

        {selectedHiddenByFilters && watchedThread ? (
          <Text textRole="caption" className="text-foreground-muted">
            {`Active context kept: ${watchedThread.title.trim() || "Untitled thread"}`}
          </Text>
        ) : null}
      </View>

      {openDropdown === "status" ? (
        <View
          accessibilityLabel="Status filter options"
          className="border-b border-border-subtle bg-surface-subtle"
        >
          <ListChoiceRow
            label={`All (${watchableThreads.length})`}
            selected={statusFilter === null}
            separated={false}
            onPress={() => {
              setStatusFilter(null);
              setOpenDropdown(null);
            }}
          />
          {statusOptions.map((option) => (
            <ListChoiceRow
              key={option.value}
              label={`${option.label} (${option.count})`}
              selected={statusFilter === option.value}
              separated
              onPress={() => {
                setStatusFilter(option.value);
                setOpenDropdown(null);
              }}
            />
          ))}
        </View>
      ) : null}

      {openDropdown === "project" ? (
        <View
          accessibilityLabel="Project filter options"
          className="border-b border-border-subtle bg-surface-subtle"
        >
          <ListChoiceRow
            label={`All (${watchableThreads.length})`}
            selected={projectFilterKey === null}
            separated={false}
            onPress={() => {
              setProjectFilterKey(null);
              setOpenDropdown(null);
            }}
          />
          {projectOptions.length === 0 ? (
            <Text
              textRole="footnote"
              className="border-t border-border-subtle px-4 py-3 text-foreground-muted"
            >
              No projects available yet.
            </Text>
          ) : (
            projectOptions.map((option) => (
              <ListChoiceRow
                key={option.key}
                label={`${option.label} (${option.count})`}
                selected={projectFilterKey === option.key}
                separated
                onPress={() => {
                  setProjectFilterKey(option.key);
                  setOpenDropdown(null);
                }}
              />
            ))
          )}
        </View>
      ) : null}

      <ListChoiceRow
        label="All threads (no focus)"
        description="Unfocused workspace view · Lens-Rig routes across all threads"
        selected={watchedThread === null}
        separated={false}
        onPress={() => onSelectWatchedKey(null)}
      />

      {watchableThreads.length === 0 ? (
        <Text
          textRole="footnote"
          className="border-t border-border-subtle px-4 py-3 text-foreground-muted"
        >
          No other T3 threads yet. Connect an environment and start a chat first.
        </Text>
      ) : shownThreads.length === 0 ? (
        <View className="gap-3 border-t border-border-subtle px-4 py-3">
          <Text textRole="footnote" className="text-foreground-muted">
            No threads match the current filters.
          </Text>
          <View className="self-start">
            <Button label="Clear filters" tone="secondary" onPress={clearAllFilters} />
          </View>
        </View>
      ) : (
        shownThreads.map((thread) => {
          const status = resolveSuperbotThreadStatus(thread);
          const statusLabel = SUPERBOT_STATUS_LABELS[status];
          const projectKey = scopedProjectKey(thread.environmentId, thread.projectId);
          const projectName = projectNameByKey.get(projectKey);
          const envLabel = environmentLabelById.get(thread.environmentId) ?? thread.environmentId;
          const descriptionParts = [
            statusLabel,
            ...(projectName ? [projectName] : []),
            envLabel,
            thread.providerInstanceId,
          ];
          return (
            <ListChoiceRow
              key={keyFor(thread)}
              label={thread.title.trim() || "Untitled thread"}
              description={descriptionParts.join(" · ")}
              selected={keyFor(thread) === watchedKey}
              separated
              onPress={() => onSelectWatchedKey(keyFor(thread))}
            />
          );
        })
      )}
    </ListSection>
  );
}

function FilterDropdownPill(props: {
  readonly icon: AppSymbolName;
  readonly label: string;
  readonly active: boolean;
  readonly expanded: boolean;
  readonly clearLabel: string;
  readonly onToggle: () => void;
  readonly onClear: (() => void) | null;
}) {
  const iconTint = props.active ? "accent-primary-text" : "accent-foreground-muted";
  return (
    <View
      className={`flex-row items-center rounded-full border ${
        props.active ? "border-primary bg-primary-subtle" : "border-border-subtle bg-grouped-card"
      }`}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={props.label}
        accessibilityState={{ expanded: props.expanded }}
        onPress={props.onToggle}
        className="flex-row items-center gap-1.5 px-3 py-1.5"
      >
        <SymbolView name={props.icon} size={13} tintColorClassName={iconTint} />
        <Text
          textRole="caption"
          className={
            props.active ? "font-t3-medium text-primary-text" : "font-t3-medium text-foreground"
          }
        >
          {props.label}
        </Text>
        <SymbolView
          name={props.expanded ? "chevron.up" : "chevron.down"}
          size={11}
          tintColorClassName={iconTint}
        />
      </Pressable>
      {props.onClear ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={props.clearLabel}
          onPress={props.onClear}
          className="items-center justify-center border-l border-border-subtle px-2 py-1.5"
        >
          <SymbolView name="xmark" size={11} tintColorClassName="accent-primary-text" />
        </Pressable>
      ) : null}
    </View>
  );
}
