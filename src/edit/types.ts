export type Scope = "system" | "global" | "env" | "project" | "builtin" | "runtime";

export type ModelForm = "string" | "object" | "templated" | "templated-unsupported" | "unknown";

export type ModelRef = {
  form: ModelForm;
  providerID: string;
  modelID: string;
  variant?: string;
  raw?: string;
};

export type AgentFields = {
  description?: string;
  mode?: "primary" | "subagent" | "all";
  hidden?: boolean;
  disable?: boolean;
  disabled?: boolean;
  model?: ModelRef;
  variant?: string;
};

export type Definition = {
  agentID: string;
  kind: "markdown" | "config" | "env-content";
  scope: Scope;
  file: string | null;
  precedence: number;
  fields: AgentFields;
  model?: ModelRef;
  variantField?: string;
  legacy?: boolean;
  ignored?: boolean;
  readOnly?: boolean;
};

export type RowRef =
  | { type: "definition"; file: string | null; agentID: string }
  | { type: "default"; file: string | null; key: "model" | "small_model" }
  | { type: "builtin"; agentID: string };

export type EditChange = {
  row: RowRef;
  kind: "set" | "clear";
  agentID?: string;
  defaultKey?: "model" | "small_model";
};

export type FileEdit = {
  path: string;
  realpath: string;
  before: string;
  after: string;
  beforeSha256: string | null;
  afterSha256: string;
  mode: number;
  uid?: number;
  gid?: number;
  targetDir: string;
  tempPath: string;
  created: boolean;
  applied: boolean;
  createdDirs: string[];
  createdEntries: string[];
  changes: EditChange[];
};

export type EditPlan = {
  summary: string;
  model: ModelRef;
  files: FileEdit[];
  warnings: string[];
  skipped: RowRef[];
};
