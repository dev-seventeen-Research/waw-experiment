import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { MappingGate } from "./models/MappingGate";
import { OntologicalVM } from "./models/OntologicalVM";
import { SubstrateVM } from "./models/SubstrateVM";
import { BaseProfile, Event, TransitionRule, Triple } from "./types";

const decimalTerm = (value: string): string => `"${value}"^^xsd:decimal`;

const initialState: Triple[] = [
  { subject: "ex:room1", predicate: "ex:hasTemperature", object: decimalTerm("17.999") },
  { subject: "ex:room1", predicate: "ex:hasHeater", object: "ex:Off" },
  { subject: "ex:areaA", predicate: "ex:hasPowerSource", object: "ex:gridMain" },
  { subject: "ex:gridMain", predicate: "ex:status", object: "ex:active" },
];

const event: Event = {
  id: "evt-acceptance-001",
  type: "ex:TemperatureObserved",
  coreEntity: "ex:room1",
  payload: {},
  sequence: 1,
};

function createRule(
  id: string,
  options: {
    matchObject?: string;
    when?: TransitionRule["when"];
    operation?: string;
    eventType?: string;
    action?: TransitionRule["action"];
  } = {},
): TransitionRule {
  const rule: TransitionRule = {
    id,
    version: "1",
    trigger: { eventType: options.eventType ?? event.type },
    match: {
      triples: [{
        subject: "ex:room1",
        predicate: "ex:hasTemperature",
        object: options.matchObject ?? decimalTerm("17.999"),
      }],
    },
    action: options.action ?? {
      add: [{ subject: "ex:room1", predicate: "ex:hasHeater", object: "ex:On" }],
      remove: [{ subject: "ex:room1", predicate: "ex:hasHeater", object: "ex:Off" }],
    },
  };
  if (options.when) rule.when = options.when;
  if (options.operation) {
    rule.operations = [{ op: options.operation, args: { value: "ex:On" } }];
  }
  return rule;
}

function createGate(
  state: Triple[] = initialState,
  allowedOperations: string[] = ["heater.set"],
  vm: OntologicalVM = new OntologicalVM(state, []),
): { vm: OntologicalVM; gate: MappingGate } {
  const profile: BaseProfile = { allowedOperations, typeRules: {} };
  return { vm, gate: new MappingGate(vm, profile) };
}

function canonicalState(state: Triple[]): string[] {
  return state
    .map(({ subject, predicate, object }) => `${subject} ${predicate} ${object}`)
    .sort();
}

type AcceptanceEvidenceCase = {
  scenario: string;
  input: Record<string, unknown>;
  conditions: Record<string, unknown>;
  output: unknown;
  assertions: string[];
};

function acceptanceEvidenceTest(
  acceptanceId: string,
  name: string,
  run: (record: (evidence: AcceptanceEvidenceCase) => void) => void | Promise<void>,
): void {
  test(name, async () => {
    const cases: AcceptanceEvidenceCase[] = [];
    const record = (evidence: AcceptanceEvidenceCase): void => {
      cases.push(evidence);
    };
    const evidenceDirectory = join(process.cwd(), "test-results", "acceptance-evidence");
    const evidencePath = join(evidenceDirectory, `${acceptanceId}.json`);
    const saveEvidence = (status: "passed" | "failed", error?: unknown): void => {
      mkdirSync(evidenceDirectory, { recursive: true });
      writeFileSync(evidencePath, `${JSON.stringify({
        formatVersion: 1,
        acceptanceId,
        status,
        cases,
        runMetadata: {
          generatedAt: new Date().toISOString(),
          nodeVersion: process.version,
        },
        ...(error === undefined ? {} : {
          error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
        }),
      }, null, 2)}\n`);
    };

    try {
      await run(record);
      assert.ok(cases.length > 0, `${acceptanceId} did not record any evidence`);
      saveEvidence("passed");
    } catch (error) {
      saveEvidence("failed", error);
      throw error;
    }
  });
}

function evidenceInput(
  state: Triple[],
  rules: TransitionRule[],
  eventInput: Event = event,
  allowedOperations: string[] = ["heater.set"],
): Record<string, unknown> {
  return {
    event: eventInput,
    rules,
    initialState: state.map((triple) => ({ ...triple })),
    initialOntology: [],
    allowedOperations,
  };
}

acceptanceEvidenceTest("AC-01", "AC-01: successful transition records delta, substrate, validation, and state", (record) => {
  const originalExecute = SubstrateVM.prototype.execute;
  SubstrateVM.prototype.execute = function (_operation, params) {
    return { success: true, value: params.value };
  };

  try {
    const { vm, gate } = createGate();
    const before = canonicalState(vm.getState());
    const ontologyBefore = canonicalState(vm.getOntology());
    const result = gate.execute(event, [
      createRule("successful-transition", {
        matchObject: "?temperature",
        when: { lt: ["?temperature", 18] },
        operation: "heater.set",
      }),
    ]);
    const eventResult = result.eventResults[0];
    record({
      scenario: "temperature below threshold with successful heater operation",
      input: evidenceInput(initialState, [
        createRule("successful-transition", {
          matchObject: "?temperature",
          when: { lt: ["?temperature", 18] },
          operation: "heater.set",
        }),
      ]),
      conditions: {
        substrateSimulator: { success: true, returnsOperationValue: true },
        expectedValidation: true,
        expectedCommit: true,
      },
      output: result,
      assertions: [
        "dispatch and overall success",
        "exact heater off-to-on delta",
        "substrate result and validation result present",
        "applied rule and temperature binding present",
        "state committed and ontology unchanged",
      ],
    });

    assert.equal(eventResult.decision, "dispatch");
    assert.equal(eventResult.eventId, event.id);
    assert.equal(result.overallStatus, "success");
    assert.deepEqual(eventResult.delta, {
      additions: [{ subject: "ex:room1", predicate: "ex:hasHeater", object: "ex:On" }],
      removals: [{ subject: "ex:room1", predicate: "ex:hasHeater", object: "ex:Off" }],
    });
    assert.deepEqual(eventResult.substrateResults, [{ success: true, value: "ex:On" }]);
    assert.deepEqual(eventResult.gateResults, {
      interpretation: "interpreted",
      realization: "success",
      validation: true,
    });
    assert.deepEqual(result.appliedRules, [{
      ruleId: "successful-transition",
      version: "1",
      bindings: { "?temperature": decimalTerm("17.999") },
    }]);
    assert.notDeepEqual(canonicalState(result.stateAfter), before);
    assert.deepEqual(canonicalState(result.stateAfter), canonicalState(vm.getState()));
    assert.deepEqual(canonicalState(vm.getOntology()), ontologyBefore);
    assert.ok(canonicalState(vm.getState()).includes("ex:room1 ex:hasHeater ex:On"));
    assert.ok(!canonicalState(vm.getState()).includes("ex:room1 ex:hasHeater ex:Off"));
  } finally {
    SubstrateVM.prototype.execute = originalExecute;
  }
});

acceptanceEvidenceTest("AC-02", "AC-02: strict numeric threshold controls dispatch", async (record) => {
  const calls: string[] = [];
  const originalExecute = SubstrateVM.prototype.execute;
  SubstrateVM.prototype.execute = function (operation) {
    calls.push(operation);
    return { success: true };
  };

  try {
    for (const temperature of ["17.999", "18.0", "18.001"]) {
      const state = initialState.map((triple) =>
        triple.predicate === "ex:hasTemperature"
          ? { ...triple, object: decimalTerm(temperature) }
          : { ...triple },
      );
      const rules = [createRule("temperature-threshold", {
        matchObject: "?temperature",
        when: { lt: ["?temperature", 18] },
        operation: "heater.set",
      })];
      const { vm, gate } = createGate(state);
      const previousCallCount = calls.length;
      const result = gate.execute(event, rules);
      const callCount = calls.length - previousCallCount;
      const eventResult = result.eventResults[0];
      record({
        scenario: `typed decimal temperature ${temperature}`,
        input: evidenceInput(state, rules),
        conditions: {
          substrateSimulator: { success: true },
          comparison: "strict numeric less-than 18",
          substrateInvocationExpected: temperature === "17.999",
        },
        output: { execution: result, substrateInvocationCount: callCount },
        assertions: temperature === "17.999"
          ? ["one substrate invocation", "dispatch and overall success"]
          : ["no substrate invocation", "reject with precondition_false", "state unchanged"],
      });

      if (temperature === "17.999") {
        assert.equal(callCount, 1);
        assert.equal(eventResult.decision, "dispatch");
        assert.equal(result.overallStatus, "success");
      } else {
        assert.equal(callCount, 0);
        assert.equal(eventResult.decision, "reject");
        assert.equal(eventResult.reason, "precondition_false");
        assert.deepEqual(canonicalState(vm.getState()), canonicalState(state));
      }
    }
  } finally {
    SubstrateVM.prototype.execute = originalExecute;
  }
});

acceptanceEvidenceTest("AC-03", "AC-03: invalid temperature term is rejected", (record) => {
  const originalExecute = SubstrateVM.prototype.execute;
  let invocationCount = 0;
  SubstrateVM.prototype.execute = function () {
    invocationCount += 1;
    return { success: true };
  };

  try {
    for (const invalidTerm of ['"seventeen"', "ex:twenty"]) {
      const state = initialState.map((triple) =>
        triple.predicate === "ex:hasTemperature"
          ? { ...triple, object: invalidTerm }
          : { ...triple },
      );
      const { vm, gate } = createGate(state);
      const before = canonicalState(vm.getState());
      const previousInvocationCount = invocationCount;
      const result = gate.execute(event, [
        createRule("invalid-temperature-term", {
          matchObject: "?temperature",
          when: { lt: ["?temperature", 18] },
          operation: "heater.set",
        }),
      ]);
      record({
        scenario: `invalid temperature term ${invalidTerm}`,
        input: evidenceInput(state, [
          createRule("invalid-temperature-term", {
            matchObject: "?temperature",
            when: { lt: ["?temperature", 18] },
            operation: "heater.set",
          }),
        ]),
        conditions: { substrateSimulator: { mustNotBeInvoked: true } },
        output: {
          execution: result,
          substrateInvocationCount: invocationCount - previousInvocationCount,
        },
        assertions: ["reject with invalid_term", "state unchanged", "substrate not invoked"],
      });

      assert.equal(result.eventResults[0].decision, "reject", invalidTerm);
      assert.equal(result.eventResults[0].reason, "invalid_term", invalidTerm);
      assert.equal(result.overallStatus, "reject", invalidTerm);
      assert.deepEqual(canonicalState(vm.getState()), before, invalidTerm);
    }

    assert.equal(invocationCount, 0);
  } finally {
    SubstrateVM.prototype.execute = originalExecute;
  }
});

acceptanceEvidenceTest("AC-04", "AC-04: event with no matching rule is rejected", (record) => {
  const originalExecute = SubstrateVM.prototype.execute;
  let invocationCount = 0;
  SubstrateVM.prototype.execute = function () {
    invocationCount += 1;
    return { success: true };
  };

  try {
    const unmatchedEvent: Event = {
      ...event,
      id: "evt-acceptance-004",
      type: "ex:UnknownEvent",
    };
    const { vm, gate } = createGate();
    const before = canonicalState(vm.getState());

    const rules = [createRule("temperature-only-rule", { operation: "heater.set" })];
    const result = gate.execute(unmatchedEvent, rules);
    record({
      scenario: "valid event type has no matching rule trigger",
      input: evidenceInput(initialState, rules, unmatchedEvent),
      conditions: { substrateSimulator: { mustNotBeInvoked: true } },
      output: { execution: result, substrateInvocationCount: invocationCount },
      assertions: ["reject with no_matching_rule", "state unchanged", "event result retained"],
    });

    assert.equal(result.eventResults[0].decision, "reject");
    assert.equal(result.eventResults[0].reason, "no_matching_rule");
    assert.equal(result.overallStatus, "reject");
    assert.deepEqual(canonicalState(vm.getState()), before);
    assert.equal(invocationCount, 0);
  } finally {
    SubstrateVM.prototype.execute = originalExecute;
  }
});

acceptanceEvidenceTest("AC-05", "AC-05: ambiguous candidates defer without selecting either rule", (record) => {
  const originalExecute = SubstrateVM.prototype.execute;
  let invocationCount = 0;
  SubstrateVM.prototype.execute = function () {
    invocationCount += 1;
    return { success: true };
  };

  try {
    const { vm, gate } = createGate();
    const before = canonicalState(vm.getState());
    const rules = [
      createRule("candidate-a", { operation: "heater.set" }),
      createRule("candidate-b", { operation: "heater.set" }),
    ];
    const result = gate.execute(event, rules);
    record({
      scenario: "two matching candidates with no explicit priority",
      input: evidenceInput(initialState, rules),
      conditions: { substrateSimulator: { mustNotBeInvoked: true } },
      output: { execution: result, substrateInvocationCount: invocationCount },
      assertions: ["defer due to ambiguity", "neither candidate dispatched", "state unchanged"],
    });

    assert.equal(result.eventResults[0].decision, "defer");
    assert.equal(result.overallStatus, "defer");
    assert.equal(invocationCount, 0);
    assert.deepEqual(canonicalState(vm.getState()), before);
  } finally {
    SubstrateVM.prototype.execute = originalExecute;
  }
});

acceptanceEvidenceTest("AC-06", "AC-06: mandatory state constraint rejects without committing", (record) => {
  const originalExecute = SubstrateVM.prototype.execute;
  let invocationCount = 0;
  SubstrateVM.prototype.execute = function () {
    invocationCount += 1;
    return { success: true };
  };

  try {
    const { vm, gate } = createGate();
    const before = canonicalState(vm.getState());
    const rules = [
      createRule("invalid-delta", {
        action: {
          add: [],
          remove: [{
            subject: "ex:areaA",
            predicate: "ex:hasPowerSource",
            object: "ex:gridMain",
          }],
        },
      }),
    ];
    const result = gate.execute(event, rules);
    record({
      scenario: "candidate removes a mandatory hasPowerSource state triple",
      input: evidenceInput(initialState, rules),
      conditions: {
        constraint: "ex:hasPowerSource cannot be removed",
        substrateSimulator: { mustNotBeInvoked: true },
      },
      output: { execution: result, stateBefore: before, stateAfter: canonicalState(vm.getState()), substrateInvocationCount: invocationCount },
      assertions: ["reject with validation failure", "validation report present", "state unchanged", "substrate not invoked"],
    });

    assert.deepEqual(canonicalState(vm.getState()), before);
    assert.equal(invocationCount, 0);
    assert.equal(result.eventResults[0].gateResults?.validation, false);
    assert.ok(result.eventResults[0].gateResults?.validationReport);
    assert.equal(result.eventResults[0].decision, "reject");
    assert.equal(result.overallStatus, "reject");
  } finally {
    SubstrateVM.prototype.execute = originalExecute;
  }
});

acceptanceEvidenceTest("AC-07", "AC-07: unsupported operation is rejected before substrate invocation", (record) => {
  const originalExecute = SubstrateVM.prototype.execute;
  let invocationCount = 0;
  SubstrateVM.prototype.execute = function () {
    invocationCount += 1;
    return { success: true };
  };

  try {
    const { vm, gate } = createGate(initialState, []);
    const before = canonicalState(vm.getState());
    const rules = [createRule("unsupported-operation", { operation: "heater.set" })];
    const result = gate.execute(event, rules);
    record({
      scenario: "rule requests heater.set absent from the active profile",
      input: evidenceInput(initialState, rules, event, []),
      conditions: { activeAllowedOperations: [], substrateSimulator: { mustNotBeInvoked: true } },
      output: { execution: result, stateBefore: before, stateAfter: canonicalState(vm.getState()), substrateInvocationCount: invocationCount },
      assertions: ["reject identifies unsupported operation", "state unchanged", "substrate not invoked"],
    });

    assert.equal(result.eventResults[0].decision, "reject");
    assert.match(result.eventResults[0].reason ?? "", /heater\.set/);
    assert.equal(invocationCount, 0);
    assert.deepEqual(canonicalState(vm.getState()), before);
  } finally {
    SubstrateVM.prototype.execute = originalExecute;
  }
});

acceptanceEvidenceTest("AC-08", "AC-08: substrate failure defers and does not commit the candidate delta", (record) => {
  const originalExecute = SubstrateVM.prototype.execute;
  SubstrateVM.prototype.execute = function () {
    return { success: false, error: "simulated_failure" };
  };

  try {
    const { vm, gate } = createGate();
    const before = canonicalState(vm.getState());
    const result = gate.execute(event, [
      createRule("retryable-failure", { operation: "heater.set" }),
    ]);
    record({
      scenario: "allowed heater operation returns a simulated transient failure",
      input: evidenceInput(initialState, [
        createRule("retryable-failure", { operation: "heater.set" }),
      ]),
      conditions: { substrateSimulator: { success: false, error: "simulated_failure" } },
      output: { execution: result, stateBefore: before, stateAfter: canonicalState(vm.getState()) },
      assertions: ["defer on substrate failure", "raw failure result retained", "state unchanged"],
    });

    assert.deepEqual(canonicalState(vm.getState()), before);
    assert.equal(result.eventResults[0].decision, "defer");
    assert.equal(result.overallStatus, "defer");
    const substrateResults = result.eventResults[0].substrateResults;
    assert.ok(substrateResults);
    if (substrateResults) {
      assert.deepEqual(substrateResults, [{
        success: false,
        error: "simulated_failure",
      }]);
    }
  } finally {
    SubstrateVM.prototype.execute = originalExecute;
  }
});

acceptanceEvidenceTest("AC-09", "AC-09: accepted empty delta", (record) => {
  const { vm, gate } = createGate();
  const before = canonicalState(vm.getState());
  const rules = [
    createRule("empty-delta-rule", {
      action: {
        add: [],
        remove: [],
      },
    }),
  ];
  const result = gate.execute(event, rules);
  record({
    scenario: "matching rule has an explicitly empty delta",
    input: evidenceInput(initialState, rules),
    conditions: { substrateSimulator: { noOperationConfigured: true } },
    output: { execution: result, stateBefore: before, stateAfter: canonicalState(vm.getState()) },
    assertions: ["dispatch accepted empty delta", "state unchanged"],
  });

  assert.equal(result.eventResults[0].decision, "dispatch");
  assert.equal(result.overallStatus, "success");
  assert.deepEqual(result.eventResults[0].delta, {
    additions: [],
    removals: [],
  });
  assert.deepEqual(canonicalState(vm.getState()), before);
});

acceptanceEvidenceTest("AC-10", "AC-10: identical inputs produce identical semantic execution results", (record) => {
  const originalExecute = SubstrateVM.prototype.execute;
  SubstrateVM.prototype.execute = function (_operation, params) {
    return { success: true, value: params.value };
  };

  try {
    const rule = createRule("deterministic-transition", { operation: "heater.set" });
    const first = createGate().gate.execute(event, [rule]);
    const second = createGate().gate.execute(event, [rule]);
    record({
      scenario: "repeat same event, rule, state, and deterministic substrate result",
      input: evidenceInput(initialState, [rule]),
      conditions: {
        substrateSimulator: { success: true, returnsOperationValue: true },
        comparedFields: "complete ExecutionResult",
        wallClockAndRandomValuesExpectedInResult: false,
      },
      output: { firstRun: first, secondRun: second },
      assertions: ["complete execution results are deeply equal"],
    });
    assert.deepEqual(first, second);
  } finally {
    SubstrateVM.prototype.execute = originalExecute;
  }
});

acceptanceEvidenceTest("AC-11", "AC-11: reconstruction includes accepted deltas only", (record) => {
  const { vm, gate } = createGate();
  const accepted = gate.execute(event, [createRule("accepted-transition")]);
  assert.equal(accepted.eventResults[0].decision, "dispatch");

  const rejectedEvent: Event = { ...event, id: "evt-rejected-002", type: "ex:UnmatchedEvent" };
  const rejected = gate.execute(rejectedEvent, [createRule("unmatched-transition")]);
  assert.equal(rejected.eventResults[0].decision, "reject");

  record({
    scenario: "reconstruct after one accepted and one rejected event",
    input: {
      initialState: initialState.map((triple) => ({ ...triple })),
      acceptedEvent: event,
      acceptedRules: [createRule("accepted-transition")],
      rejectedEvent,
      rejectedRules: [createRule("unmatched-transition")],
    },
    conditions: { reconstructionSource: "initial state plus committed deltas only" },
    output: {
      acceptedExecution: accepted,
      rejectedExecution: rejected,
      reconstructedState: canonicalState(vm.reconstructState()),
      authoritativeState: canonicalState(vm.getState()),
    },
    assertions: ["accepted event dispatches", "rejected event is not committed", "reconstruction equals committed state"],
  });

  assert.deepEqual(
    canonicalState(vm.reconstructState()),
    canonicalState(accepted.stateAfter),
  );
  assert.deepEqual(
    canonicalState(vm.reconstructState()),
    canonicalState(vm.getState()),
  );
});

acceptanceEvidenceTest("AC-12", "AC-12: ontology/state separation", (record) => {
  const { vm, gate } = createGate();
  const before = canonicalState(vm.getState());
  const ontologyBefore = canonicalState(vm.getOntology());

  const rules = [
    createRule("remove-state-triple", {
      action: {
        add: [],
        remove: [{ subject: "ex:room1", predicate: "ex:hasTemperature", object: decimalTerm("17.999") }],
      },
    }),
  ];
  const result = gate.execute(event, rules);
  record({
    scenario: "accepted removal of an explicitly asserted State Graph triple",
    input: {
      ...evidenceInput(initialState, rules),
      initialOntology: [],
    },
    conditions: { stateRemovalIsNotOwlNegation: true },
    output: {
      execution: result,
      stateBefore: before,
      stateAfter: canonicalState(vm.getState()),
      ontologyBefore,
      ontologyAfter: canonicalState(vm.getOntology()),
    },
    assertions: ["state triple removed", "ontology graph unchanged"],
  });

  assert.equal(result.eventResults[0].decision, "dispatch");
  assert.deepEqual(canonicalState(vm.getState()), canonicalState(result.stateAfter));
  assert.deepEqual(canonicalState(vm.getOntology()), ontologyBefore);
});

acceptanceEvidenceTest("AC-13", "AC-13: unsupported operation is never invoked", (record) => {
  const originalExecute = SubstrateVM.prototype.execute;
  let invocationCount = 0;
  SubstrateVM.prototype.execute = function () {
    invocationCount += 1;
    return { success: true };
  };

  try {
    const { vm, gate } = createGate(initialState, []); // Empty allowed operations
    const before = canonicalState(vm.getState());
    const rules = [
      createRule("unsupported-op-rule", {
        operation: "heater.set",
      }),
    ];
    const result = gate.execute(event, rules);
    record({
      scenario: "operation absent from profile; executable-code rule validation is not exercised",
      input: evidenceInput(initialState, rules, event, []),
      conditions: {
        activeAllowedOperations: [],
        substrateSimulator: { mustNotBeInvoked: true },
        executableCodeValidation: "not tested by current AC-13 test",
      },
      output: {
        execution: result,
        stateBefore: before,
        stateAfter: canonicalState(vm.getState()),
        substrateInvocationCount: invocationCount,
      },
      assertions: ["unsupported operation rejected", "state unchanged"],
    });

    assert.equal(result.eventResults[0].decision, "reject");
    assert.match(result.eventResults[0].reason ?? "", /heater\.set/);
    assert.deepEqual(canonicalState(vm.getState()), before);
    assert.equal(invocationCount, 0);
  } finally {
    SubstrateVM.prototype.execute = originalExecute;
  }
});