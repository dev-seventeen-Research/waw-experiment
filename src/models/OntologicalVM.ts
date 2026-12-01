import { Triple, Delta, Event, TransitionRule, CandidateDelta, RuleEvaluation } from "../types";

function parseNumericLiteral(term: string): number | undefined {
  const typedLiteral = /^"([+-]?(?:\d+(?:\.\d*)?|\.\d+))"\^\^(?:xsd:decimal|<http:\/\/www\.w3\.org\/2001\/XMLSchema#decimal>)$/.exec(term);
  const lexicalValue = typedLiteral?.[1] ?? term;

  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(lexicalValue)) {
    return undefined;
  }

  const value = Number(lexicalValue);
  return Number.isFinite(value) ? value : undefined;
}

/**
 * Ontological VM (World VM)
 * Manages the RDF graph, OWL 2 ontology, current state, event history,
 * and accepted transition traces. It is the source of truth for the current state.
 */
export class OntologicalVM {
  private stateGraph: Triple[];
  private ontologyGraph: Triple[];
  private history: Event[];
  private acceptedDeltas: Delta[];
  private initialState: Triple[];
  private candidateDeltas: CandidateDelta[] = [];

  constructor(initialState: Triple[], initialOntology: Triple[]) {
    this.initialState = [...initialState];
    this.stateGraph = [...initialState];
    this.ontologyGraph = [...initialOntology];
    this.history = [];
    this.acceptedDeltas = [];
  }

  /**
   * Evaluates a transition rule against the current state and an event.
   * Returns a CandidateDelta if the rule matches, otherwise null.
   */
  public evaluateRule(rule: TransitionRule, event: Event): RuleEvaluation {
    // Check if the event type matches the rule's trigger
    if (rule.trigger.eventType !== event.type) {
      return { candidate: null, reason: "no_matching_rule" };
    }

    // 1. Match triples and bind variables
    const variableBindings: Record<string, string> = {};
    const matchesAll = rule.match.triples.every(matchTriple => {
      const isVariable = matchTriple.object.startsWith("?");
      const facts = this.getFactsAbout(matchTriple.subject);
      const fact = facts.find(t =>
        t.predicate === matchTriple.predicate && 
        (isVariable || t.object === matchTriple.object) &&
        (!isVariable ||
          variableBindings[matchTriple.object] === undefined ||
          variableBindings[matchTriple.object] === t.object)
      );

      if (!fact) return false;

      if (isVariable) {
        variableBindings[matchTriple.object] = fact.object;
      }
      return true;
    });

    if (!matchesAll) {
      return { candidate: null, reason: "no_matching_rule" };
    }

    // 2. Evaluate 'when' clause
    if (rule.when) {
      for (const [operator, values] of Object.entries(rule.when)) {
        const [varName, threshold] = values;
        const term = variableBindings[varName];
        if (term === undefined) {
          return { candidate: null, reason: "invalid_term" };
        }

        const actualValue = parseNumericLiteral(term);
        if (actualValue === undefined || !Number.isFinite(threshold)) {
          return { candidate: null, reason: "invalid_term" };
        }

        switch (operator) {
          case "lt":
            if (!(actualValue < threshold)) {
              return { candidate: null, reason: "precondition_false" };
            }
            break;
          case "gt":
            if (!(actualValue > threshold)) {
              return { candidate: null, reason: "precondition_false" };
            }
            break;
          case "eq":
            if (actualValue !== threshold) {
              return { candidate: null, reason: "precondition_false" };
            }
            break;
          default:
            return { candidate: null, reason: "invalid_term" };
        }
      }
    }

    const newDelta: Delta = {
      additions: rule.action.add,
      removals: rule.action.remove
    };
    const candidate: CandidateDelta = {
      id: `candidate-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
      delta: newDelta,
      rule,
      bindings: variableBindings
    };
    this.candidateDeltas.push(candidate);
    return { candidate };
  }

  /**
   * Applies an accepted delta to the history and reconstructs the state graph.
   * @param delta - The delta to apply.
   */
  public applyDelta(delta: Delta): void {
    this.acceptedDeltas.push(delta);
    this.reconstructState();
  }

  /**
   * Reconstructs the state graph from the initial state and the history of accepted deltas.
   * This ensures that the current state is a deterministic projection of the history.
   * @returns The reconstructed state graph.
   */
  public reconstructState(): Triple[] {
    // Start with a copy of the initial state
    let newState: Triple[] = [...this.initialState];

    // Apply all accepted deltas in order
    for (const delta of this.acceptedDeltas) {
      // Remove triples in R_t
      const removalIds = new Set(delta.removals.map(r => `${r.subject},${r.predicate},${r.object}`));
      newState = newState.filter(t => 
        !removalIds.has(`${t.subject},${t.predicate},${t.object}`)
      );

      // Add triples in A_t
      for (const addition of delta.additions) {
        const id = `${addition.subject},${addition.predicate},${addition.object}`;
        const exists = newState.some(t => `${t.subject},${t.predicate},${t.object}` === id);
        if (!exists) {
          newState.push(addition);
        }
      }
    }

    this.stateGraph = newState;
    return this.stateGraph
  }

  /**
   * Validates a candidate delta against domain constraints (e.g., SHACL).
   * @param delta - The delta to validate.
   * @returns true if the delta is valid, false otherwise.
   */
  public validateDelta(delta: Delta): boolean {
    // Basic structural check
    if (delta.additions.length === 0 && delta.removals.length === 0) {
      return true; // Empty delta is always valid
    }

    // Basic consistency check: ensure we aren't removing something that doesn't exist
    // or adding something that is already there (though applyDelta handles duplicates).
    const currentTriples = this.stateGraph.map(t => `${t.subject},${t.predicate},${t.object}`);
    for (const r of delta.removals) {
      if (!currentTriples.includes(`${r.subject},${r.predicate},${r.object}`)) {
        // In a strict system, removing a non-existent triple might be a failure.
        // For this PoC, we'll allow it but log it or treat as a warning.
      }
    }

    return true;
  }


  /**
   * Graph Exploration Helpers
   */

  /**
   * Finds all triples where the subject is the given entity.
   * @param subject - The entity to find facts about.
   */
  public getFactsAbout(subject: string): Triple[] {
    return this.stateGraph.filter(t => t.subject === subject);
  }

  /**
   * Finds all triples where the object is the given entity.
   * @param object - The entity to find relations to.
   */
  public getRelationsTo(object: string): Triple[] {
    return this.stateGraph.filter(t => t.object === object);
  }

  /**
   * Finds all triples for a specific predicate.
   * @param predicate - The property to query.
   */
  public getTriplesByPredicate(predicate: string): Triple[] {
    return this.stateGraph.filter(t => t.predicate === predicate);
  }

  /**
   * Returns the current state graph.
   */
  public getState(): Triple[] {
    return this.stateGraph;
  }

  /**
   * Finds all triples in the ontology graph.
   * @param predicate - The property to query.
   */
  public getOntologyTriplesByPredicate(predicate: string): Triple[] {
    return this.ontologyGraph.filter(t => t.predicate === predicate);
  }

  /**
   * Finds all triples in the ontology graph where the subject is the given entity.
   * @param subject - The entity to find facts about.
   */
  public getOntologyFactsAbout(subject: string): Triple[] {
    return this.ontologyGraph.filter(t => t.subject === subject);
  }

  /**
   * Returns the ontology graph.
   */
  public getOntology(): Triple[] {
    return this.ontologyGraph;
  }
}