import assert from "node:assert/strict";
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
    action: {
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

test("AC-02: strict numeric threshold controls dispatch", async (t) => {
  const calls: string[] = [];
  const originalExecute = SubstrateVM.prototype.execute;
  SubstrateVM.prototype.execute = function (operation) {
    calls.push(operation);
    return { success: true };
  };

  try {
    for (const temperature of ["17.999", "18.0", "18.001"]) {
      await t.test(`temperature ${temperature}`, () => {
        const state = initialState.map((triple) =>
          triple.predicate === "ex:hasTemperature"
            ? { ...triple, object: decimalTerm(temperature) }
            : { ...triple },
        );
        const { vm, gate } = createGate(state);
        const previousCallCount = calls.length;
        const result = gate.execute(event, [
          createRule("temperature-threshold", {
            matchObject: "?temperature",
            when: { lt: ["?temperature", 18] },
            operation: "heater.set",
          }),
        ]);
        const callCount = calls.length - previousCallCount;
        const eventResult = result.eventResults[0];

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
      });
    }
  } finally {
    SubstrateVM.prototype.execute = originalExecute;
  }
});

test("AC-05: ambiguous candidates defer without selecting either rule", () => {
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

    assert.equal(result.eventResults[0].decision, "defer");
    assert.equal(result.overallStatus, "defer");
    assert.equal(invocationCount, 0);
    assert.deepEqual(canonicalState(vm.getState()), before);
  } finally {
    SubstrateVM.prototype.execute = originalExecute;
  }
});

test("AC-06: post-state validation failure rejects without committing", () => {
  const originalExecute = SubstrateVM.prototype.execute;
  let invocationCount = 0;
  SubstrateVM.prototype.execute = function () {
    invocationCount += 1;
    return { success: true };
  };

  class InvalidatingVM extends OntologicalVM {
    public validateDelta(): boolean {
      return false;
    }
  }

  try {
    const vm = new InvalidatingVM(initialState, []);
    const { gate } = createGate(initialState, ["heater.set"], vm);
    const before = canonicalState(vm.getState());
    const result = gate.execute(event, [
      createRule("invalid-delta", { operation: "heater.set" }),
    ]);

    assert.deepEqual(canonicalState(vm.getState()), before);
    assert.equal(invocationCount, 0);
    assert.equal(result.eventResults[0].gateResults?.validation, false);
    assert.equal(result.eventResults[0].decision, "reject");
    assert.equal(result.overallStatus, "reject");
  } finally {
    SubstrateVM.prototype.execute = originalExecute;
  }
});

test("AC-07: unsupported operation is rejected before substrate invocation", () => {
  const originalExecute = SubstrateVM.prototype.execute;
  let invocationCount = 0;
  SubstrateVM.prototype.execute = function () {
    invocationCount += 1;
    return { success: true };
  };

  try {
    const { vm, gate } = createGate(initialState, []);
    const before = canonicalState(vm.getState());
    const result = gate.execute(event, [
      createRule("unsupported-operation", { operation: "heater.set" }),
    ]);

    assert.equal(result.eventResults[0].decision, "reject");
    assert.match(result.eventResults[0].reason ?? "", /heater\.set/);
    assert.equal(invocationCount, 0);
    assert.deepEqual(canonicalState(vm.getState()), before);
  } finally {
    SubstrateVM.prototype.execute = originalExecute;
  }
});

test("AC-08: substrate failure defers and does not commit the candidate delta", () => {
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

test("AC-10: identical inputs produce identical semantic execution results", () => {
  const originalExecute = SubstrateVM.prototype.execute;
  SubstrateVM.prototype.execute = function (_operation, params) {
    return { success: true, value: params.value };
  };

  try {
    const rule = createRule("deterministic-transition", { operation: "heater.set" });
    const first = createGate().gate.execute(event, [rule]);
    const second = createGate().gate.execute(event, [rule]);
    assert.deepEqual(first, second);
  } finally {
    SubstrateVM.prototype.execute = originalExecute;
  }
});

test("AC-11: reconstruction includes accepted deltas only", () => {
  const { vm, gate } = createGate();
  const accepted = gate.execute(event, [createRule("accepted-transition")]);
  assert.equal(accepted.eventResults[0].decision, "dispatch");

  const rejectedEvent: Event = { ...event, id: "evt-rejected-002", type: "ex:UnmatchedEvent" };
  const rejected = gate.execute(rejectedEvent, [createRule("unmatched-transition")]);
  assert.equal(rejected.eventResults[0].decision, "reject");

  assert.deepEqual(
    canonicalState(vm.reconstructState()),
    canonicalState(accepted.stateAfter),
  );
  assert.deepEqual(
    canonicalState(vm.reconstructState()),
    canonicalState(vm.getState()),
  );
});
