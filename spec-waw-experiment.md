# VM Verification Program Requirements Definition

**Document Status:** Initial Draft
**Purpose:** To define a verification program that provides events to a limited world described in RDF/OWL 2, executes and verifies transitions, and outputs the resulting deltas outside of the VM configuration.

## 1. Purpose and Positioning

This program is a reference implementation capable of being embedded into applications for conducting small-scale verification of event-driven ontological computation. Instead of including code in the body of the paper, it is executed as an independent program so that input/output contracts and experimental results can be verified separately.

The core challenge of this verification is to make the following flow reproducible within a limited world:

1. Describe the initial world and constraints in RDF/OWL 2.
2. Receive events and evaluate transition rules described in JSON.
3. The Ontological VM generates candidate state deltas.
4. The Mapping Gate verifies the candidates and maps them to processes for the Substrate VM.
5. The Mapping Gate interprets the results from the Substrate VM and finalizes the accepted state deltas.
6. Output deltas, events, judgments, and execution traces outside of the VM configuration.

The "VM" in this document refers to execution components within an application that have independent roles. Implementation of OS-level virtual machines or hypervisors is out of scope.

## 2. Design Principles

- The Ontological VM owns the authoritative state and history of the ontology.
- The Substrate VM does not hold authoritative ontological state or experience history.
- Transition rules are described as JSON data and interpreted by a provisional engine written in TypeScript. Arbitrary TypeScript code is not embedded within transition rules.
- State changes are represented as explicit addition/deletion deltas. Transitions where the state graph does not change due to an event are permitted.
- Distinguish between JSON notation, RDF/OWL 2 semantics, and TypeScript engine execution rules.
- Prioritize the ability to reproduce the same judgments and deltas for the same initial state, rule set, event sequence, and infrastructure profile.
- The PoC processes a finite and explicit sequence of events. It does not include functionality to autonomously perceive events from the outside.

## 3. Terminology and Structure

### 3.1 Ontological VM (World VM)

Maintains the target world as an RDF graph and manages OWL 2 ontologies, current state, event history, and traces of accepted transitions. It is the semantic authority for the current state and history.

### 3.2 Mapping Gate

An adjustment and translation layer placed between the Ontological VM and the Substrate VM. It serves the roles of an Interpretation Engine and a Realization Engine.

- Interpretation Engine: Matches events with the world state to identify the scope, applicable constraints, and candidate transitions.
- Realization Engine: Converts selected candidate transitions into execution plans relative to the infrastructure profile and receives the results.
- The Gate judges candidates as either `dispatch`, `defer`, or `reject`.

### 3.3 Substrate VM (Physics VM)

Executes limited deterministic operations. In the PoC, it handles primitive operations and result values within a simulation and does not cause side effects on real hardware, networks, or files. Temporary memory during execution is permitted, but persistent semantic states are not maintained.

### 3.4 Host / Export Boundary

Receives initial data, events, rules, and infrastructure profiles from the host application or CLI. Returns finalized results as standardized JSON so they can be saved, displayed, and compared outside of the VM configuration.

## 4. Data Model

### 4.1 Graph Divisions

The implementation handles, at minimum, the following graphs or logically separated data sets:

- **Ontology graph:** Classes, properties, vocabulary, and relatively stable OWL 2 axioms.
- **State graph:** RDF facts currently valid for the target world. These are the targets of direct addition/deletion by transition rules.
- **Event and experience log:** A history that appends input events, judgments, accepted deltas, and execution traces.
- **Candidate delta:** Proposed state changes that are not yet finalized. These are separated from the state graph before finalization.

Transition rules in the PoC can modify facts in the State graph described using OWL vocabulary. Dynamically rewriting class definitions or property definitions in the Ontology graph is out of scope for the PoC. If this is permitted in the future, the meaning of versioning and re-inference for vocabulary and axioms will be defined separately.

### 4.2 Deltas

Candidate deltas are based on the following form:

$$
\Delta_t = (A_t, R_t), \qquad
G_{t+1} = (G_t \setminus R_t) \cup A_t,
$$

where $G_t$ is the current State graph, $A_t$ is the set of added triples, and $R_t$ is the set of removed triples. Accepted events where the delta is empty (i.e., $A_t=R_t=\varnothing$) are also permitted. In such cases, the event and execution results are still recorded in the history.

Deletion is an operation that removes an explicit fact from the State graph and does not automatically imply logical negation in OWL. Do not confuse the Open World Assumption of OWL with the addition/deletion on the State graph used in this verification.

### 4.3 Event Records

Each event record contains, at minimum, a unique ID, event type, target or core entity, payload, input order, and processing result. Regardless of whether an event is accepted, deferred, or rejected, the received event and judgment result must be traceable later.

The event history is append-only. The current state must be reconstructible from the initial state and the application of accepted deltas or an equivalent deterministic projection.

## 5. Transition Rule Description

### 5.1 Format

Transition rules are described in JSON. The following example is for illustrative purposes and does not define the final JSON Schema.

```json
{
  "version": "0.1",
  "id": "enable-heater-below-threshold",
  "trigger": {
    "eventType": "ex:TemperatureObserved"
  },
  "match": {
    "triples": [
      ["?room", "ex:temperature", "?temperature"],
      ["?room", "ex:heaterState", "ex:Off"],
      ["?room", "ex:powerAvailable", "true"]
    ]
  },
  "when": {
    "lt": ["?temperature", 18]
  },
  "effect": {
    "stateDelta": {
      "remove": [["?room", "ex:heaterState", "ex:Off"]],
      "add": [["?room", "ex:heaterState", "ex:On"]]
    },
    "operations": [
      {
        "op": "heater.set",
        "args": {"room": "?room", "state": "On"}
      }
    ]
  },
  "onAmbiguous": "defer"
}
```

### 5.2 Required Rule Elements for PoC

- `id` and rule format `version`.
- `trigger`: The event type to be triggered. Optionally specify the event target.
- `match`: Triple patterns and variable bindings on the State graph.
- `when`: Type-defined comparison and logical guards.
- `effect.stateDelta`: State triples to add or remove. Empty deltas are allowed.
- `effect.operations`: Zero or more permitted primitive operations to pass to the Substrate VM.
- Explicit handling for ambiguous matches, multiple candidates, or unmet prerequisites.

PoC graph matching is performed using the limited triple patterns defined in the specifications. Execution of arbitrary code or evaluation of arbitrary SPARQL strings is not a mandatory requirement. Type comparison rules for numeric, string, IRI, and language-tagged strings are fixed at the start of implementation.

### 5.3 Boundary with OWL Inference

Transition rules can modify subjects of OWL descriptions on the State graph. However, results from OWL 2 axiom reasoning are distinguished from triples explicitly stored in the State graph. The PoC does not require the implementation of a full OWL 2 inference engine. If inference results are used for rule matching, the OWL 2 profile, reasoner, and handling of inference results must be fixed as implementation choices and recorded in the trace.

## 6. Processing Contract

1. Validate the input event format and add a reception record to the event history.
2. Identify the transition rule that matches the `trigger`.
3. Construct an event-centric input bundle including the necessary State graph scope, constraints, and whether OWL inference is utilized.
4. Evaluate `match` and `when` to generate candidate deltas and candidate primitive operations.
5. If no candidate exists, if it is ambiguous, or if there is a conflict, `defer` or `reject` as per rule specifications and do not change the state.
6. The Mapping Gate validates the candidate delta and execution plan, permitting only operations included in the base profile.
7. The Substrate VM deterministically executes the permitted operations and returns the raw results without state.
8. The Interpretation Engine interprets the results and, if necessary, finalizes the candidate state delta.
9. Validate the State graph after applying the candidate delta. If validation fails or the Substrate VM fails, the delta is not finalized.
10. Upon success, finalize the state delta and trace, and return the result JSON.

The PoC's Substrate VM is a simulator and does not perform irreversible actions in the real world. Under this premise, the recording of events, updating of states, and finalization of execution results are synchronized as a single atomic operation.

## 7. Constraint Validation

Before finalizing a candidate delta, at least the following must be validated:

- Triples to be added/removed belong to the permitted graph and vocabulary.
- Handling of removals, types, and numeric comparisons follow the rule specifications.
- The next state satisfies the declared structural and domain constraints.
- Operations for the Substrate VM are declared within the profile.
- The execution result satisfies the expected result conditions of the selected transition rule.

SHACL is recommended for validating the shape of delta data and the State graph after transition. When validating deltas with SHACL, represent the delta as a validation target graph or perform an equivalent structural validation against JSON input. SHACL validation alone does not prove the semantic correctness of the event and transition.

## 8. Determinism, Conflict, and Failure Handling

- In the PoC, event sequences are processed sequentially in the order of input. Parallel execution of concurrent events or distributed consensus is out of scope.
- Candidate selection, deltas, and outputs must be deterministic for the same input and same rule version.
- If multiple rules match simultaneously, they are not executed in an implicit order. If no explicit priority is defined, `defer`red or `reject`ed is used.
- Unlimited recursive firing from a single event is prohibited. As a principle, the PoC performs only one pass of transition evaluation per event.
- `defer`red and `reject`ed do not modify the State graph. Both leave a reason in the trace.
- Candidate deltas are not finalized in cases of Substrate VM failure, validation failure, or unmet prerequisites.
- Accepted deltas are recorded linked to their cause event and rule version.

## 9. External Interface

The primary interface is a TypeScript library function callable from applications, and CLI execution using the same contract is also supported. Since the application's technical stack cannot be verified from this workspace, direct integration with specific frontends or servers is not assumed in these specifications.

### 9.1 Input

Input is JSON-compatible and includes at least the following:

- Initial Ontology graph and State graph, or relative paths to them.
- Transition rule set and format version.
- An ordered, finite sequence of events.
- Base profile indicating permitted operations, types, and numeric rules for the Substrate VM.
- SHACL shape or equivalent validation settings.

### 9.2 Output

The result JSON includes at least the following:

- Overall results and `dispatch`, `defer`, and `reject` for each event.
- Accepted addition/removal triple deltas.
- State version before/after or a reproducible state reference.
- Applied rule ID/version, trigger event ID, and match bindings.
- Mapping Gate judgment, base operations, base results, and validation results.
- Machine-readable reasons for deferral, rejection, or failure.
- A result indicating if the delta is empty. An empty delta is not treated the same as a failure.

Input/output formats such as JSON-LD, Turtle, and N-Quads will be selected during implementation. Internal logic contracts do not depend on specific serialization formats.

## 10. Minimum Verification Scenario (Provisional)

The initial fixture uses a room with only room temperature, a heater, and power status.

- Initial State graph: Records room temperature, heater state, and power availability.
- Event: Input `TemperatureObserved` and the observed value.
- Rule: If temperature is below the threshold and power is available, generate a candidate delta to turn the heater `On` and a `heater.set` operation.
- Substrate VM: Simulates `heater.set` and returns a deterministic success or failure result.
- Finalization: The Gate reflects the accepted delta in the State graph only after confirming the result and constraint validation.
- External Output: Returns addition/removal deltas, judgment, input events, validation results, and base results in JSON.

This scenario is a placeholder to formalize the specifications; users may replace it with another limited world.

## 11. Acceptance Criteria

1. Expected deltas can be generated, validated, and finalized from rules that uniquely match valid events.
2. The State graph does not change for events that do not match the trigger.
3. Unmet prerequisites, ambiguous candidates, and rule conflicts are `defer`red or `reject`ed as specified, with reasons output.
4. Candidate deltas that fail SHACL or equivalent validation are not finalized.
5. Candidate state deltas are not finalized upon Substrate VM failure.
6. Accepted events with empty deltas are recorded in the history and output normally as having no state delta.
7. Re-running the same input yields the same judgment, delta, and trace content.
8. The state after accepted transitions can be reconstructed from the output deltas relative to the initial state.
9. No arbitrary code is embedded in rule JSON, and no unauthorized base operations are executed.
10. All input/output examples, fixtures, rules, and shape definitions are handled via relative paths within the workspace.

## 12. Out of Scope for PoC

- Any OWL 2 axiom updates or implementation of a completely new OWL 2 inference engine.
- General-purpose rule processing system compatible with SWRL.
- Execution of arbitrary SPARQL, arbitrary TypeScript, or arbitrary plugins within rules.
- Event perception from external sensors or side effects on real hardware/networks.
- Consensus on parallel/distributed events, conflict resolution, or fault-tolerant distributed execution.
- A general-purpose graph compiler applicable to any domain.
- Embedding experimental code into this paper.

## 13. Items to Finalize Before Implementation

- RDF library, SHACL processing system, and (if necessary) OWL 2 reasoner.
- JSON Schema for the JSON rule format, and strict type rules for RDF terms, variable bindings, and comparison operations.
- Physical partitioning method between State graph and Ontology graph, and version ID assignment method.
- Delta serialization format and stable triple ordering.
- Deduplication keys and replay contracts for duplicate event retransmissions.
- Retry conditions for `defer`ed events.
- Integration method with the main application. This will be decided once the application source or execution environment is confirmed.
