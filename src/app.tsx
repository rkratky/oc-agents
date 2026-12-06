import { appendFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { createTwoFilesPatch } from "diff";
import { Box, Text, useApp, useInput } from "ink";
import type React from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  type AgentState,
  type Discovery,
  discover,
  filterGlobalOnly,
  mergeApiAgents,
} from "./discovery/sources.js";
import { buildPlan, resolveTargetFile, type Target } from "./edit/plan.js";
import { applyPlan, undoLast } from "./edit/transaction.js";
import type { EditPlan, ModelRef, RowRef } from "./edit/types.js";
import { formatModelRef, modelRefsEqual, parseModelRef } from "./model/ref.js";
import { collectSecretValues, redactText, sanitizeDisplay } from "./security/secrets.js";
import { type Catalog, fetchCatalog, type Priority, topRanked } from "./sources/modelCompare.js";
import {
  listAgents,
  listModels,
  type ModelCatalog,
  type OpenCodeModel,
} from "./sources/opencode.js";
import { type ColorRole, roleColor, roleProps, useTheme } from "./theme.js";
import { cacheDir, stateDir } from "./util/paths.js";

type StyleOptions = { bold?: boolean; italic?: boolean };

function useStyles(): {
  style: (
    role: ColorRole,
    options?: StyleOptions,
  ) => {
    color?: string;
    bold?: boolean;
    italic?: boolean;
  };
  fg: (role: ColorRole) => string | undefined;
  selection: (active: boolean) => { inverse?: boolean };
} {
  const theme = useTheme();
  return {
    style: (role, options) => roleProps(theme.palette, role, theme.depth, options),
    fg: (role) => roleColor(theme.palette, role, theme.depth),
    selection: (active) => (active && theme.palette.name !== "plain" ? { inverse: true } : {}),
  };
}

function Muted(props: { children: React.ReactNode }): React.ReactElement {
  const { style } = useStyles();
  return <Text {...style("muted")}>{props.children}</Text>;
}

export type ChangeSummary = {
  summary: string;
  model: string;
  files: string[];
  at: string;
};

type Props = {
  location: string;
  offline?: boolean;
  noApi?: boolean;
  globalOnly?: boolean;
  refresh?: boolean;
  catalogUrl?: string;
  onHistoryChange?: (history: ChangeSummary[]) => void;
  onQuit?: () => void;
};

type UiRow = {
  key: string;
  label: string;
  group: string;
  row: RowRef;
  agent?: AgentState;
  model?: ModelRef;
  source?: string;
  hidden?: boolean;
  disabled?: boolean;
  definitionCount?: number;
};

type PickerItem = {
  label: string;
  section: "alias" | "mc" | "opencode" | "custom";
  model: ModelRef;
  note?: string;
  variants: string[];
};

type PendingPlan = {
  plan: EditPlan;
  keys: string[];
};

type Modal = "picker" | "variant" | "diff" | "help" | "custom" | null;

export function App(props: Props): React.ReactElement {
  const app = useApp();
  const { style, fg } = useStyles();
  const [discovery, setDiscovery] = useState<Discovery | null>(null);
  const [models, setModels] = useState<ModelCatalog | null>(null);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [catalogAge, setCatalogAge] = useState<string>("");
  const [cursor, setCursor] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [changedBatches, setChangedBatches] = useState<string[][]>([]);
  const [modal, setModal] = useState<Modal>(null);
  const [filter, setFilter] = useState("");
  const [agentFilter, setAgentFilter] = useState("");
  const [filterMode, setFilterMode] = useState(false);
  const [pickerCursor, setPickerCursor] = useState(0);
  const [priority, setPriority] = useState<Priority>("balanced");
  const [pending, setPending] = useState<{ model: ModelRef; variants: string[] } | null>(null);
  const [variantCursor, setVariantCursor] = useState(0);
  const [pendingPlan, setPendingPlan] = useState<PendingPlan | null>(null);
  const [diff, setDiff] = useState("");
  const [message, setMessage] = useState("Loading...");
  const [warnings, setWarnings] = useState<string[]>([]);
  const [showHidden, setShowHidden] = useState(false);
  const [target, setTarget] = useState<Target>({ kind: "global" });
  const [customValue, setCustomValue] = useState("");
  const [secrets, setSecrets] = useState<string[]>([]);
  const [history, setHistory] = useState<ChangeSummary[]>([]);
  const mutationInFlightRef = useRef(false);
  const loadSeqRef = useRef(0);

  const load = async (keepMessage = false, skipApi = false, light = false) => {
    const seq = ++loadSeqRef.current;
    setMessage("Loading...");
    try {
      let nextDiscovery = await discover(props.location);
      if (seq !== loadSeqRef.current) return;
      if (props.globalOnly) nextDiscovery = filterGlobalOnly(nextDiscovery);
      if (process.env.OC_AGENTS_DEBUG) {
        await mkdir(stateDir(), { recursive: true, mode: 0o700 });
        await appendFile(
          path.join(stateDir(), "debug.log"),
          JSON.stringify({
            at: new Date().toISOString(),
            location: nextDiscovery.info.location,
            warnings: nextDiscovery.warnings,
            sources: nextDiscovery.sources.map((source) => source.path),
          }) + "\n",
        );
        if (seq !== loadSeqRef.current) return;
      }
      setSecrets(collectSecretValues(nextDiscovery.sources));
      if (!props.noApi && !props.globalOnly && !skipApi) {
        const api = await listAgents({
          location: props.location,
          waitMs: 1500,
          expected: (agents) => {
            const byId = new Map(agents.map((agent) => [agent.id, agent]));
            return nextDiscovery.agents.every((agent) => {
              if (!agent.builtin) return byId.has(agent.id);
              if (!agent.effectiveModel) return true;
              const apiAgent = byId.get(agent.id);
              return Boolean(
                apiAgent?.model && apiAgent.model.modelID === agent.effectiveModel.modelID,
              );
            });
          },
        });
        if (seq !== loadSeqRef.current) return;
        nextDiscovery = mergeApiAgents(nextDiscovery, api.agents, api.approximate);
      }
      setDiscovery(nextDiscovery);
      setWarnings(nextDiscovery.warnings);
      if (light) return;
      const modelCatalog = await listModels({
        location: props.location,
        noApi: props.noApi,
      });
      if (seq !== loadSeqRef.current) return;
      setModels(modelCatalog);
      try {
        const result = await fetchCatalog({
          cacheDir: cacheDir(),
          offline: props.offline,
          refresh: props.refresh,
          url: props.catalogUrl,
        });
        if (seq !== loadSeqRef.current) return;
        setCatalog(result.catalog);
        const age = Math.round((Date.now() - result.fetchedAt) / 60000);
        setCatalogAge(age < 60 ? `${age}m old` : `${Math.round(age / 60)}h old`);
        if (result.warning) setMessage(result.warning);
      } catch (error) {
        if (seq !== loadSeqRef.current) return;
        setCatalog(null);
        setCatalogAge("unavailable");
        setMessage(`Model Compare unavailable: ${(error as Error).message}`);
      }
      if (seq !== loadSeqRef.current) return;
      if (modelCatalog.warning) setMessage(modelCatalog.warning);
      if (!keepMessage) setMessage("");
    } catch (error) {
      if (seq !== loadSeqRef.current) return;
      setMessage(`Error: ${(error as Error).message}`);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  useEffect(() => {
    props.onHistoryChange?.(history);
  }, [history]);

  const rows = useMemo(
    () => (discovery ? buildRows(discovery, showHidden) : []),
    [discovery, showHidden],
  );
  const visibleRows = rows.filter((row) => rowMatches(row, agentFilter));
  const current = visibleRows[Math.min(cursor, Math.max(0, visibleRows.length - 1))];
  const changed = useMemo(() => new Set(changedBatches.flat()), [changedBatches]);

  useEffect(() => {
    if (cursor >= visibleRows.length) setCursor(Math.max(0, visibleRows.length - 1));
  }, [visibleRows.length, cursor]);

  const pickerItems = useMemo(
    () => buildPickerItems(models, catalog, priority),
    [models, catalog, priority],
  );
  const filteredPicker = pickerItems.filter((item) =>
    `${item.label} ${item.note ?? ""} ${pickerSource(item)}`
      .toLowerCase()
      .includes(filter.toLowerCase()),
  );

  const openPicker = () => {
    if (mutationInFlightRef.current) return;
    const rowsToUse =
      selected.size > 0 ? rows.filter((row) => selected.has(row.key)) : current ? [current] : [];
    if (rowsToUse.length === 0) {
      setMessage("Nothing selected");
      return;
    }
    setPending(null);
    setFilter("");
    setPickerCursor(0);
    setModal("picker");
  };

  const chooseModel = async (item: PickerItem) => {
    if (mutationInFlightRef.current) return;
    if (item.section === "custom") {
      setCustomValue("");
      setModal("custom");
      return;
    }
    const model = item.model;
    if (item.section === "alias" || item.variants.length === 0) {
      await preview(model);
      return;
    }
    setPending({
      model,
      variants: [model.variant ?? "", ...item.variants.filter((v) => v !== model.variant)],
    });
    setVariantCursor(0);
    setModal("variant");
  };

  const preview = async (model: ModelRef, actionKind: "set" | "clear" = "set") => {
    if (!discovery || mutationInFlightRef.current) return;
    const rowsToUse =
      selected.size > 0 ? rows.filter((row) => selected.has(row.key)) : current ? [current] : [];
    mutationInFlightRef.current = true;
    try {
      const next = await buildPlan(
        discovery,
        rowsToUse.map((row) => row.row),
        model,
        target,
        actionKind,
      );
      const diffs = next.files.map((file) =>
        createTwoFilesPatch(file.path, file.path, file.before, file.after, "before", "after", {
          context: 3,
        }),
      );
      const changedRefs = new Set(
        next.files
          .filter((file) => file.created || file.before !== file.after)
          .flatMap((file) => file.changes)
          .map((change) => refKey(change.row)),
      );
      setPendingPlan({ plan: next, keys: [...changedRefs] });
      setDiff(redactText(diffs.join("\n"), secrets));
      setModal("diff");
      setMessage("");
    } catch (error) {
      setModal(null);
      setPendingPlan(null);
      setMessage(`Cannot plan: ${(error as Error).message}`);
    } finally {
      mutationInFlightRef.current = false;
    }
  };

  const awaitPreview = (model: ModelRef) => {
    void preview(model);
  };

  const apply = async () => {
    if (!pendingPlan || mutationInFlightRef.current) return;
    const currentPlan = pendingPlan;
    if (currentPlan.plan.files.length === 0) {
      setModal(null);
      setPendingPlan(null);
      setMessage("No changes");
      return;
    }
    mutationInFlightRef.current = true;
    try {
      await applyPlan(currentPlan.plan, { stateDir: stateDir() });
      setChangedBatches((previous) => [...previous, currentPlan.keys]);
      setHistory((previous) => [
        ...previous,
        {
          summary: currentPlan.plan.summary,
          model: formatModelRef(currentPlan.plan.model),
          files: currentPlan.plan.files.map((file) => file.path),
          at: new Date().toISOString(),
        },
      ]);
      setSelected(new Set());
      setModal(null);
      setPendingPlan(null);
      await load(true, true, true);
      setMessage(`Applied ${currentPlan.plan.files.length} file(s). Press u to undo.`);
    } catch (error) {
      setMessage(`Apply failed: ${(error as Error).message}`);
    } finally {
      mutationInFlightRef.current = false;
    }
  };

  const undo = async () => {
    if (mutationInFlightRef.current) return;
    mutationInFlightRef.current = true;
    try {
      const result = await undoLast(stateDir());
      if (!result) {
        setMessage("Nothing to undo");
        return;
      }
      setHistory((previous) => previous.slice(0, -1));
      setChangedBatches((previous) => previous.slice(0, -1));
      await load(true, true, true);
      setMessage(`Undo restored ${result.restored} file(s), skipped ${result.skipped}`);
    } catch (error) {
      setMessage(`Undo failed: ${(error as Error).message}`);
    } finally {
      mutationInFlightRef.current = false;
    }
  };

  const reload = async () => {
    if (mutationInFlightRef.current) return;
    mutationInFlightRef.current = true;
    try {
      await load();
    } finally {
      mutationInFlightRef.current = false;
    }
  };

  useInput((input, key) => {
    if (modal === "diff") {
      if (mutationInFlightRef.current) return;
      if (key.return || input === "y") void apply();
      else if (key.escape || input === "n") {
        setModal(null);
        setPendingPlan(null);
      }
      return;
    }
    if (modal === "help") {
      if (key.escape || input === "?" || input === "q") setModal(null);
      return;
    }
    if (modal === "variant") {
      if (!pending || mutationInFlightRef.current) return;
      if (key.upArrow) setVariantCursor((value) => Math.max(0, value - 1));
      else if (key.downArrow)
        setVariantCursor((value) => Math.min(pending.variants.length - 1, value + 1));
      else if (key.escape) setModal(null);
      else if (key.return) {
        const variant = pending.variants[variantCursor] ?? "";
        const model = { ...pending.model, ...(variant ? { variant } : { variant: undefined }) };
        setModal(null);
        void preview(model);
      }
      return;
    }
    if (modal === "custom") {
      if (mutationInFlightRef.current) return;
      if (key.escape) {
        setModal("picker");
        return;
      }
      if (key.backspace || key.delete) {
        setCustomValue((value) => value.slice(0, -1));
        return;
      }
      if (key.return) {
        try {
          const model = parseModelRef(customValue);
          setModal(null);
          awaitPreview(model);
        } catch (error) {
          setMessage(`Invalid model id: ${(error as Error).message}`);
        }
        return;
      }
      if (input && !key.ctrl && !key.meta) setCustomValue((value) => value + input);
      return;
    }
    if (modal === "picker") {
      if (mutationInFlightRef.current) return;
      if (key.escape) {
        setModal(null);
        setFilter("");
        return;
      }
      if (key.upArrow) setPickerCursor((value) => Math.max(0, value - 1));
      else if (key.downArrow)
        setPickerCursor((value) => Math.min(filteredPicker.length - 1, value + 1));
      else if (key.tab) {
        setPriority((value) =>
          value === "balanced" ? "price" : value === "price" ? "quality" : "balanced",
        );
        setPickerCursor(0);
      } else if (key.return) {
        const item = filteredPicker[pickerCursor];
        if (item) void chooseModel(item);
      } else if (key.backspace || key.delete) {
        setFilter((value) => value.slice(0, -1));
      } else if (input && !key.ctrl && !key.meta) {
        setFilter((value) => value + input);
        setPickerCursor(0);
      }
      return;
    }

    if (filterMode) {
      if (key.escape) {
        setFilterMode(false);
        setAgentFilter("");
        return;
      }
      if (key.return) {
        setFilterMode(false);
        return;
      }
      if (key.backspace || key.delete) {
        setAgentFilter((value) => value.slice(0, -1));
        setCursor(0);
        return;
      }
      if (input && !key.ctrl && !key.meta) {
        setAgentFilter((value) => value + input);
        setCursor(0);
      }
      return;
    }
    if (input === "/") {
      setFilterMode(true);
      setAgentFilter("");
      return;
    }
    if (input === "q" || input === "q\r") {
      if (props.onQuit) props.onQuit();
      else app.exit();
      return;
    }
    if (input === "?") {
      setModal("help");
      return;
    }
    if (key.upArrow) setCursor((value) => Math.max(0, value - 1));
    else if (key.downArrow) setCursor((value) => Math.min(visibleRows.length - 1, value + 1));
    else if (input === " ") {
      if (!current) return;
      const next = new Set(selected);
      if (next.has(current.key)) next.delete(current.key);
      else next.add(current.key);
      setSelected(next);
    } else if (input === "a") {
      const group = current?.group;
      if (group) {
        const next = new Set(selected);
        for (const row of visibleRows) if (row.group === group) next.add(row.key);
        setSelected(next);
      }
    } else if (input === "A") {
      setSelected(new Set(visibleRows.map((row) => row.key)));
    } else if (input === "d") {
      const group = current?.group;
      if (group) {
        const next = new Set(selected);
        for (const row of visibleRows) if (row.group === group) next.delete(row.key);
        setSelected(next);
      }
    } else if (input === "D") {
      setSelected(new Set());
    } else if (input === "m" || key.return) {
      openPicker();
    } else if (input === "c") {
      if (!discovery || !current || mutationInFlightRef.current) return;
      void preview({ form: "unknown", providerID: "", modelID: "", raw: "" }, "clear");
    } else if (input === "u") {
      void undo();
    } else if (input === "g") {
      if (mutationInFlightRef.current) return;
      setTarget({ kind: "global" });
      setMessage("New entries: Global");
    } else if (input === "p") {
      if (mutationInFlightRef.current) return;
      if (!discovery?.info.projectRoot || discovery.projectDisabled || discovery.info.homeWide) {
        setMessage("Project target unavailable");
      } else {
        setTarget({ kind: "project" });
        setMessage("New entries: Project");
      }
    } else if (input === "h") {
      setShowHidden((value) => !value);
    } else if (input === "r") {
      void reload();
    }
  });

  if (!discovery) {
    return (
      <Box flexDirection="column">
        <Text {...style("body", { bold: true })}>oc-agents</Text>
        <Text {...style("muted")}>{message}</Text>
      </Box>
    );
  }

  const columns = process.stdout.columns ?? 100;
  const contentWidth = Math.max(60, columns - 4);
  const listWidth = Math.max(36, Math.min(70, Math.floor(contentWidth * 0.55)));
  const detailWidth = Math.max(26, contentWidth - listWidth - 2);
  const maxRows = Math.max(8, (process.stdout.rows ?? 24) - 12);
  const start = Math.max(
    0,
    Math.min(cursor - Math.floor(maxRows / 2), visibleRows.length - maxRows),
  );
  const windowRows = visibleRows.slice(start, start + maxRows);
  return (
    <Box flexDirection="column">
      {modal === "help" ? (
        <Help />
      ) : (
        <Box borderStyle="round" borderColor={fg("chrome")} paddingX={1} flexDirection="column">
          <Header discovery={discovery} catalogAge={catalogAge} message={message} />
          {warnings.slice(0, 3).map((warning) => (
            <Text key={warning} {...style("warning")}>
              ! {sanitizeDisplay(warning)}
            </Text>
          ))}
          {agentFilter || filterMode ? (
            <Text {...style("accent", { bold: false })}>
              filter: {agentFilter}
              {filterMode ? " (typing)" : ""}
            </Text>
          ) : null}
          <Box>
            <Box flexDirection="column" width={listWidth}>
              <RowList
                rows={windowRows}
                cursor={cursor - start}
                selected={selected}
                changed={changed}
                width={listWidth}
              />
            </Box>
            <Box flexDirection="column" width={detailWidth} paddingLeft={1}>
              <Detail row={current} discovery={discovery} width={detailWidth} />
            </Box>
          </Box>
          <Footer selected={selected.size} target={target.kind} columns={columns} />
        </Box>
      )}
      {modal === "picker" ? (
        <Picker
          items={filteredPicker}
          cursor={pickerCursor}
          filter={filter}
          priority={priority}
          total={pickerItems.length}
        />
      ) : null}
      {modal === "variant" && pending ? (
        <Variant variants={pending.variants} cursor={variantCursor} model={pending.model} />
      ) : null}
      {modal === "custom" ? (
        <Box
          flexDirection="column"
          borderStyle="round"
          borderColor={fg("chrome")}
          paddingX={1}
          marginTop={1}
        >
          <Text {...style("body", { bold: true })}>Custom model id</Text>
          <Text>{customValue || "(provider/model or provider/model#variant)"}</Text>
          <Text>
            <Key>enter</Key>
            <Muted> accept · </Muted>
            <Key>esc</Key>
            <Muted> back</Muted>
          </Text>
        </Box>
      ) : null}
      {modal === "diff" && pendingPlan ? <Diff diff={diff} plan={pendingPlan.plan} /> : null}
    </Box>
  );
}

function buildRows(discovery: Discovery, showHidden: boolean): UiRow[] {
  const rows: UiRow[] = [];
  for (const value of discovery.defaults) {
    rows.push({
      key: `default:${value.key}:${value.file ?? ""}`,
      label: value.key === "model" ? "Default model" : "Small model",
      group: "Defaults",
      row: { type: "default", file: value.file, key: value.key },
      model: value.value,
      source: value.file ?? "env",
    });
  }
  for (const agent of discovery.agents) {
    if (agent.hidden && !showHidden) continue;
    if (agent.builtin) {
      rows.push({
        key: `builtin:${agent.id}`,
        label: agent.name,
        group: "Built-ins",
        row: { type: "builtin", agentID: agent.id },
        agent,
        model: agent.effectiveModel,
        source: agent.effectiveSource ?? "inherits default",
        hidden: agent.hidden,
        disabled: agent.disabled,
      });
      continue;
    }
    const definitions = [...agent.definitions].sort((a, b) => a.precedence - b.precedence);
    for (const [index, definition] of definitions.entries()) {
      const scope =
        definition.scope === "project"
          ? "Project"
          : definition.scope === "env"
            ? "Environment"
            : definition.scope === "system"
              ? "System"
              : "Global";
      rows.push({
        key: `definition:${definition.file ?? ""}:${agent.id}:${index}`,
        label: agent.id,
        group: scope,
        row: { type: "definition", file: definition.file, agentID: agent.id },
        agent,
        model: agent.effectiveModel,
        source: definition.file ?? "env content",
        hidden: agent.hidden,
        disabled: agent.disabled,
        definitionCount: definitions.length,
      });
    }
  }
  const order = ["Defaults", "Built-ins", "Global", "Project", "Environment", "System"];
  return rows.sort((a, b) => {
    const group = order.indexOf(a.group) - order.indexOf(b.group);
    return group !== 0 ? group : a.label.localeCompare(b.label);
  });
}

function buildPickerItems(
  models: ModelCatalog | null,
  catalog: Catalog | null,
  priority: Priority,
): PickerItem[] {
  const items: PickerItem[] = [];
  const aliasNames = ["balanced", "price", "quality"];
  for (const name of aliasNames) {
    const id = `model-compare/${name}`;
    const entry = models?.models.find(
      (model) => model.providerID === "openrouter" && model.id === id,
    );
    if (!entry || entry.enabled === false || entry.name?.endsWith("(unavailable)")) continue;
    items.push({
      label: name,
      section: "alias",
      model: parseModelRef(`openrouter/${id}`),
      note:
        models?.source === "cli"
          ? "unverified (API unavailable)"
          : `alias -> ${entry.modelID ?? entry.id}`,
      variants: [],
    });
  }
  if (catalog) {
    for (const model of topRanked(catalog, priority, 10)) {
      const ref = parseModelRef(`openrouter/${model.id}`);
      const api = models?.models.find(
        (entry) => entry.providerID === "openrouter" && entry.id === model.id,
      );
      const variants = api?.variants.map((variant) => variant.id) ?? [];
      const auto =
        model.quality_effort && variants.includes(model.quality_effort)
          ? model.quality_effort
          : undefined;
      items.push({
        label: model.name ?? model.id,
        section: "mc",
        model: { ...ref, ...(auto ? { variant: auto } : {}) },
        note: `#${catalog.rankings[priority].indexOf(model.id) + 1} · q ${model.quality ?? "?"} · $${model.pricing?.blended_per_1m ?? "?"}/M`,
        variants,
      });
    }
  }
  for (const model of models?.models ?? []) {
    if (!model.enabled) continue;
    const ref = `${model.providerID}/${model.id}`;
    items.push({
      label: model.name ?? ref,
      section: "opencode",
      model: parseModelRef(ref),
      note: ref,
      variants: model.variants.map((variant) => variant.id),
    });
  }
  items.push({
    label: "Custom model id...",
    section: "custom",
    model: { form: "unknown", providerID: "", modelID: "", raw: "" },
    variants: [],
  });
  return items;
}

function refKey(row: RowRef): string {
  if (row.type === "default") return `default:${row.key}:${row.file ?? ""}`;
  if (row.type === "builtin") return `builtin:${row.agentID}`;
  return `definition:${row.file ?? ""}:${row.agentID}`;
}

function rowMatches(row: UiRow, filter: string): boolean {
  if (!filter) return true;
  const value =
    `${row.label} ${row.group} ${row.model ? formatModelRef(row.model) : ""} ${row.source ?? ""}`.toLowerCase();
  return value.includes(filter.toLowerCase());
}

function Header(props: {
  discovery: Discovery;
  catalogAge: string;
  message: string;
}): React.ReactElement {
  const { style } = useStyles();
  return (
    <Box flexDirection="column" marginBottom={1}>
      <Text {...style("body", { bold: true })} wrap="truncate">
        oc-agents 0.1.0 · {sanitizeDisplay(props.discovery.info.location)} · catalog{" "}
        {props.catalogAge}
      </Text>
      {props.message ? <Text {...style("warning")}>{props.message}</Text> : null}
    </Box>
  );
}

function RowList(props: {
  rows: UiRow[];
  cursor: number;
  selected: Set<string>;
  changed: Set<string>;
  width: number;
}): React.ReactElement {
  const { style, selection } = useStyles();
  if (props.rows.length === 0) return <Text {...style("muted")}>No agents found</Text>;
  const nameWidth = Math.min(
    26,
    Math.max(10, ...props.rows.map((row) => sanitizeDisplay(row.label).length)),
  );
  let lastGroup = "";
  return (
    <Box flexDirection="column">
      {props.rows.map((row, index) => {
        const group = row.group !== lastGroup ? row.group : "";
        lastGroup = row.group;
        const checked = props.selected.has(row.key);
        const isChanged = !checked && props.changed.has(refKey(row.row));
        const cursor = index === props.cursor;
        const name = sanitizeDisplay(row.label);
        const badges = `${row.hidden ? " H" : ""}${row.disabled ? " D" : ""}`;
        const model = sanitizeDisplay(row.model ? formatModelRef(row.model) : "inherits default");
        return (
          <Box key={row.key} flexDirection="column">
            {group ? <Text {...style("accent", { bold: true })}>{group}</Text> : null}
            <Text {...selection(cursor)} wrap="truncate">
              {cursor ? ">" : " "}{" "}
              <Text {...(cursor ? {} : checked || isChanged ? style("success") : {})}>
                {checked ? "[x]" : isChanged ? "[✓]" : "[ ]"}
              </Text>{" "}
              <Text {...(cursor ? {} : style("accent", { bold: true }))}>
                {(name + badges).padEnd(nameWidth)}
              </Text>{" "}
              <Text {...(cursor ? {} : style("muted"))}>{model}</Text>
            </Text>
          </Box>
        );
      })}
    </Box>
  );
}

function DetailLine(props: { label: string; value: string; dim?: boolean }): React.ReactElement {
  const { style } = useStyles();
  return (
    <Text wrap="truncate">
      <Text {...style("accent", { bold: true })}>{props.label}:</Text>{" "}
      <Text {...(props.dim ? style("muted") : {})}>{props.value}</Text>
    </Text>
  );
}

function Detail(props: { row?: UiRow; discovery: Discovery; width: number }): React.ReactElement {
  const { style } = useStyles();
  const row = props.row;
  if (!row) return <Text {...style("muted")}>No selection</Text>;
  return (
    <Box flexDirection="column">
      <Text {...style("accent", { bold: true })} wrap="truncate">
        {sanitizeDisplay(row.label)}
      </Text>
      <DetailLine label="group" value={row.group} />
      {row.agent ? <DetailLine label="mode" value={row.agent.mode} /> : null}
      {row.agent?.description ? (
        <DetailLine label="description" value={sanitizeDisplay(row.agent.description)} />
      ) : null}
      <DetailLine
        label="model"
        value={sanitizeDisplay(row.model ? formatModelRef(row.model) : "not set")}
      />
      <DetailLine label="source" value={sanitizeDisplay(row.source ?? "unknown")} dim />
      {row.definitionCount && row.definitionCount > 1 ? (
        <Text {...style("warning")}>{row.definitionCount} definitions; effective one shown</Text>
      ) : null}
      {row.agent && row.agent.definitions.length > 0 ? (
        <Box flexDirection="column" marginTop={1}>
          <Text {...style("accent", { bold: true })}>Definitions</Text>
          {row.agent.definitions.map((definition, index) => (
            <Text key={`${definition.file}:${index}`} wrap="truncate">
              <Text {...style("muted")}>{definition.file ?? "env content"}:</Text>{" "}
              <Text {...style("accent", { bold: false })}>
                {definition.model ? formatModelRef(definition.model) : "not set"}
              </Text>
            </Text>
          ))}
        </Box>
      ) : null}
    </Box>
  );
}

function Key(props: { children: React.ReactNode }): React.ReactElement {
  const { style } = useStyles();
  return <Text {...style("accent", { bold: true })}>{props.children}</Text>;
}

function Footer(props: { selected: number; target: string; columns: number }): React.ReactElement {
  const line = (
    <>
      <Muted>
        {props.selected} sel · {props.target} ·{" "}
      </Muted>
      <Key>space</Key>
      <Muted> select · </Muted>
      <Key>a</Key>/<Key>A</Key>
      <Muted> group · </Muted>
      <Key>d</Key>/<Key>D</Key>
      <Muted> clear · </Muted>
      <Key>enter</Key>/<Key>m</Key>
      <Muted> model · </Muted>
      <Key>u</Key>
      <Muted> undo · </Muted>
      <Key>?</Key>
      <Muted> help · </Muted>
      <Key>q</Key>
      <Muted> quit</Muted>
    </>
  );
  if (props.columns >= 100) {
    return (
      <Box marginTop={1}>
        <Text wrap="truncate">{line}</Text>
      </Box>
    );
  }
  return (
    <Box marginTop={1} flexDirection="column">
      <Text wrap="truncate">
        <Muted>
          {props.selected} sel · {props.target} ·{" "}
        </Muted>
        <Key>space</Key>
        <Muted> select · </Muted>
        <Key>a</Key>/<Key>A</Key>
        <Muted> group · </Muted>
        <Key>d</Key>/<Key>D</Key>
        <Muted> clear</Muted>
      </Text>
      <Text wrap="truncate">
        <Key>enter</Key>/<Key>m</Key>
        <Muted> model · </Muted>
        <Key>u</Key>
        <Muted> undo · </Muted>
        <Key>?</Key>
        <Muted> help · </Muted>
        <Key>q</Key>
        <Muted> quit</Muted>
      </Text>
    </Box>
  );
}

function pickerSource(item: PickerItem): string {
  if (item.section === "opencode") return "OpenCode";
  if (item.section === "custom") return "Custom";
  return "Model Compare";
}

function Picker(props: {
  items: PickerItem[];
  cursor: number;
  filter: string;
  priority: Priority;
  total: number;
}): React.ReactElement {
  const { style, fg, selection } = useStyles();
  const start = Math.max(0, Math.min(props.cursor - 8, props.items.length - 18));
  const visible = props.items.slice(start, start + 18);
  const labelWidth = Math.min(
    44,
    Math.max(
      22,
      ...visible.map((item) => {
        const suffix = item.model.variant ? `#${item.model.variant}` : "";
        return `${item.label}${suffix}`.length;
      }),
    ),
  );
  return (
    <Box
      flexDirection="column"
      borderStyle="round"
      borderColor={fg("chrome")}
      paddingX={1}
      marginTop={1}
    >
      <Text {...style("body", { bold: true })}>Choose a model for the selected rows</Text>
      <Text>
        <Muted>filter: </Muted>
        <Text {...style("accent", { bold: false })}>{props.filter || "(type to search)"}</Text>
      </Text>
      <Text>
        <Muted>priority: </Muted>
        <Text {...style("accent", { bold: true })}>{props.priority}</Text>
        <Muted> (</Muted>
        <Key>tab</Key>
        <Muted> switches) · {props.total} models</Muted>
      </Text>
      <Box flexDirection="column" marginTop={1} marginBottom={1}>
        <Text {...style("accent", { bold: true })}>
          {"  "}
          {"SOURCE".padEnd(14)} {"MODEL".padEnd(labelWidth)} INFO
        </Text>
        {visible.map((item, index) => {
          const absolute = start + index;
          const suffix = item.model.variant ? `#${item.model.variant}` : "";
          const gap = " ".repeat(Math.max(0, labelWidth - item.label.length - suffix.length));
          const cursor = absolute === props.cursor;
          return (
            <Text key={`${item.section}:${item.label}:${index}`} {...selection(cursor)}>
              <Text>{cursor ? "> " : "  "}</Text>
              <Text {...(cursor ? {} : style("muted"))}>{pickerSource(item).padEnd(14)}</Text>{" "}
              <Text {...(cursor ? {} : style("accent", { bold: true }))}>{item.label}</Text>
              {suffix ? (
                <Text {...(cursor ? {} : style("warning", { bold: true }))}>{suffix}</Text>
              ) : null}
              <Text>{gap}</Text> <Text {...(cursor ? {} : style("muted"))}>{item.note ?? ""}</Text>
            </Text>
          );
        })}
      </Box>
      <Text>
        <Key>enter</Key>
        <Muted> choose · </Muted>
        <Key>esc</Key>
        <Muted> cancel · type to filter</Muted>
      </Text>
    </Box>
  );
}

function Variant(props: {
  variants: string[];
  cursor: number;
  model: ModelRef;
}): React.ReactElement {
  const { style, fg, selection } = useStyles();
  return (
    <Box
      flexDirection="column"
      borderStyle="round"
      borderColor={fg("chrome")}
      paddingX={1}
      marginTop={1}
    >
      <Text {...style("body", { bold: true })}>Variant for {formatModelRef(props.model)}</Text>
      {props.variants.map((variant, index) => {
        const cursor = index === props.cursor;
        return (
          <Text key={variant || "default"} {...selection(cursor)}>
            {cursor ? "> " : "  "}
            {variant || "model default"}
          </Text>
        );
      })}
      <Text>
        <Key>enter</Key>
        <Muted> choose · </Muted>
        <Key>esc</Key>
        <Muted> cancel</Muted>
      </Text>
    </Box>
  );
}

function Diff(props: { diff: string; plan: EditPlan }): React.ReactElement {
  const { style, fg } = useStyles();
  const lines = props.diff.split("\n").slice(0, 40);
  return (
    <Box
      flexDirection="column"
      borderStyle="round"
      borderColor={fg("chrome")}
      paddingX={1}
      marginTop={1}
    >
      <Text {...style("body", { bold: true })}>{props.plan.summary}</Text>
      {props.plan.warnings.map((warning) => (
        <Text key={warning} {...style("warning")}>
          ! {warning}
        </Text>
      ))}
      {lines.map((line, index) => (
        <Text
          key={index}
          {...(line.startsWith("+")
            ? style("success")
            : line.startsWith("-")
              ? style("danger")
              : line.startsWith("@@")
                ? style("accent", { bold: false })
                : {})}
        >
          {line}
        </Text>
      ))}
      <Box marginTop={1}>
        <Text>
          <Key>enter</Key>/<Key>y</Key>
          <Muted> apply · </Muted>
          <Key>esc</Key>/<Key>n</Key>
          <Muted> cancel</Muted>
        </Text>
      </Box>
    </Box>
  );
}

function Help(): React.ReactElement {
  const { style, fg } = useStyles();
  const entries: Array<[string, string]> = [
    ["up / down", "move"],
    ["space", "select or deselect"],
    ["a", "select all agents in the current group"],
    ["A", "select all listed agents"],
    ["d", "deselect all agents in the current group"],
    ["D", "deselect all listed agents"],
    ["enter / m", "choose a model for the selected rows"],
    ["c", "clear the model assignment"],
    ["u", "undo the most recent apply"],
    ["/", "filter agents"],
    ["g / p", "send new entries to Global / Project"],
    ["h", "show or hide hidden agents"],
    ["r", "reload files and the OpenCode API"],
    ["?", "show this help"],
    ["q", "quit"],
    ["esc", "close this help"],
  ];
  return (
    <Box flexDirection="column" borderStyle="round" borderColor={fg("chrome")} paddingX={1}>
      <Text {...style("accent", { bold: true })}>Keys</Text>
      {entries.map(([key, description]) => (
        <Text key={key}>
          <Text {...style("accent", { bold: true })}>{key.padEnd(12)}</Text>{" "}
          <Text {...style("muted")}>{description}</Text>
        </Text>
      ))}
      <Text>
        <Text {...style("success")}>[✓]</Text>
        <Muted> changed this run · </Muted>
        <Text {...style("success")}>[x]</Text>
        <Muted> selected</Muted>
      </Text>
    </Box>
  );
}
