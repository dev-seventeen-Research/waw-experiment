/**
 * Represents an RDF triple.
 */
export type Triple = {
  subject: string;
  predicate: string;
  object: string;
};

/**
 * Represents a state difference (Delta).
 * A_t: Set of added triples
 * R_t: Set of removed triples
 */
export type Delta = {
  additions: Triple[];
  removals: Triple[];
};

/**
 * Represents a candidate state difference that has been identified but not yet applied.
 */
export type CandidateDelta = {
  id: string;
  delta: Delta;
  rule: TransitionRule;
  bindings: Record<string, string>;
  decision?: "dispatch" | "defer" | "reject";
  decisionReason?: string;
  gateResults?: {
    interpretation: string;
    realization: string;
    validation: boolean;
    validationReport?: string;
  };
  substrateResults?: Record<string, any>[];
};

/**
 * Represents an Event.
 */
export type Event = {
  id: string;
  type: string;
  coreEntity?: string;
  payload: Record<string, any>;
  sequence: number;
  result?: string; // "dispatch", "defer", "reject"
};

/**
 * Represents a Transition Rule (mapped from JSON).
 */
export type TransitionRule = {
  version: string;
  id: string;
  trigger: {
    eventType: string;
  };
  match: {
    triples: Triple[];
  };
  action: {
    add: Triple[];
    remove: Triple[];
  };
  // Other fields for execution planning, etc.
  operations?: {
    op: string;
    args: Record<string, any>;
  }[];
  when?: Record<string, [string, number]>;
  onAmbiguous?: "dispatch" | "defer" | "reject";
};

export type RuleEvaluation = {
  candidate: CandidateDelta | null;
  reason?: "no_matching_rule" | "precondition_false" | "invalid_term";
};

/**
 * Represents the Base Profile (Substrate VM's allowed operations and types).
 */
export type BaseProfile = {
  allowedOperations: string[];
  typeRules: Record<string, any>;
};

/**
 * Represents the final execution result to be exported as JSON.
 */
export type ExecutionResult = {
  overallStatus: "success" | "defer" | "reject";
  eventResults: {
    eventId: string;
    decision: CandidateDelta["decision"];
    reason?: string;
    delta?: Delta;
    gateResults?: CandidateDelta["gateResults"];
    substrateResults?: CandidateDelta["substrateResults"];
  }[];
  stateBefore: Triple[];
  stateAfter: Triple[];
  appliedRules: {
    ruleId: string;
    version: string;
    bindings: Record<string, string>;
  }[];
  gateResults: CandidateDelta["gateResults"];
};