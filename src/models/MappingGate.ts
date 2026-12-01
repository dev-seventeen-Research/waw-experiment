import { Delta, Event, TransitionRule, BaseProfile, CandidateDelta, ExecutionResult } from "../types";
import { OntologicalVM } from "./OntologicalVM";
import { SubstrateVM } from "./SubstrateVM";

/**
 * Mapping Gate
 * Acts as an adjustment and translation layer between Ontological VM and Substrate VM.
 * It performs interpretation and realization of transitions.
 */
export class MappingGate {
  private worldVM: OntologicalVM;
  private baseProfile: BaseProfile;

  constructor(worldVM: OntologicalVM, baseProfile: BaseProfile) {
    this.worldVM = worldVM;
    this.baseProfile = baseProfile;
  }

  /**
   * Interprets an event and identifies candidate transitions.
   */
  public interpret(event: Event, rules: TransitionRule[]): CandidateDelta[] {
    return this.evaluateCandidates(event, rules).candidates;
  }

  private evaluateCandidates(
    event: Event,
    rules: TransitionRule[],
  ): { candidates: CandidateDelta[]; rejectionReason?: string } {
    const candidates: CandidateDelta[] = [];
    let rejectionReason: string | undefined;
    for (const rule of rules) {
      const evaluation = this.worldVM.evaluateRule(rule, event);
      const candidate = evaluation.candidate;
      if (candidate) {
        candidate.rule = rule;
        const decisionResult = this.decide(candidate.delta, rule);
        candidate.decision = decisionResult.decision;
        candidate.decisionReason = decisionResult.reason;
        candidates.push(candidate);
      } else if (evaluation.reason && evaluation.reason !== "no_matching_rule") {
        rejectionReason = evaluation.reason;
      }
    }

    return { candidates, rejectionReason };
  }


  /**
   * Realizes a selected candidate transition into an execution plan.
   */
  public realize(
    candidate: CandidateDelta,
  ): { decision: "dispatch" | "defer" | "reject"; reason?: string } {
    const substrateVM = new SubstrateVM();
    
    // Verify operations against the base profile
    if (candidate.rule?.operations) {
      for (const op of candidate.rule.operations) {
        if (!this.baseProfile.allowedOperations.includes(op.op)) {
          candidate.gateResults = {
            interpretation: "interpreted",
            realization: "reject_unsupported_op",
            validation: false
          };
          return {
            decision: "reject",
            reason: `unsupported_operation: ${op.op}`,
          };
        }
      }
    }

    // Verify the candidate delta before applying it
    if (!this.worldVM.validateDelta(candidate.delta)) {
      candidate.gateResults = {
        interpretation: "interpreted",
        realization: "failed_validation",
        validation: false,
        validationReport: "Candidate delta failed State Graph validation.",
      };
      return { decision: "reject", reason: "post_state_validation_failed" };
    }

    try {
      // Execute operations on Substrate VM
      if (candidate?.rule?.operations && candidate.rule.operations.length > 0) {
        const results: Record<string, any>[] = [];
        for (const op of candidate.rule.operations) {
          const result = substrateVM.execute(op.op, op.args);
          results.push(result);
          candidate.substrateResults = results;
          
          if (result.success === false) {
            candidate.gateResults = {
              interpretation: "interpreted",
              realization: "defer_substrate_failure",
              validation: true
            };
            return { decision: "defer", reason: "substrate_failure" };
          }
        }
      }

      // Apply the final delta to the world VM
      this.worldVM.applyDelta(candidate.delta);
      candidate.gateResults = {
        interpretation: "interpreted",
        realization: "success",
        validation: true
      };
      return { decision: "dispatch" };
    } catch (error) {
      candidate.gateResults = {
        interpretation: "interpreted",
        realization: "failed_apply",
        validation: true
      };
      console.error("Delta application failed", error);
      return { decision: "reject", reason: "delta_apply_failed" };
    }
  }


  /**
   * Decides whether to dispatch, defer, or reject a transition.
   */
  public decide(delta: Delta, rule: TransitionRule): { decision: "dispatch" | "defer" | "reject"; reason?: string } {
    // Check if operations are allowed by the base profile
    if (rule.operations) {
      for (const op of rule.operations) {
        if (!this.baseProfile.allowedOperations.includes(op.op)) {
          return { decision: "reject", reason: `Operation ${op.op} is not allowed by the base profile.` };
        }
      }
    }

    // Logic to decide based on other constraints
    // For example, if the rule is marked as 'defer' on ambiguity
    if (rule.onAmbiguous === "defer") {
      return { decision: "defer", reason: "Rule is marked as defer on ambiguity." };
    }

    return { decision: "dispatch" };
  }

  /**
   * Executes the full transition process for a given event and set of rules.
   * Orchestrates interpretation, decision, and realization, and returns the final ExecutionResult.
   */
  public execute(event: Event, rules: TransitionRule[]): ExecutionResult {
    const { candidates, rejectionReason } = this.evaluateCandidates(event, rules);
    const stateBefore = this.worldVM.getState().map(triple => ({ ...triple }));

    if (candidates.length > 1) {
      return {
        overallStatus: "defer",
        eventResults: [{
          eventId: event.id,
          decision: "defer",
          reason: "ambiguous_candidates",
        }],
        stateBefore: stateBefore,
        stateAfter: this.worldVM.getState().map(triple => ({ ...triple })),
        appliedRules: [],
        gateResults: undefined
      };
    }

    const candidate = candidates[0];
    if (!candidate) {
      return {
        overallStatus: "reject",
        eventResults: [{
          eventId: event.id,
          decision: "reject",
          reason: rejectionReason ?? "no_matching_rule",
        }],
        stateBefore,
        stateAfter: this.worldVM.getState().map(triple => ({ ...triple })),
        appliedRules: [],
        gateResults: undefined
      };
    }

    const candidateDecision = candidate.decision ?? "reject";
    if (candidateDecision !== "dispatch") {
      return {
        overallStatus: candidateDecision,
        eventResults: [{
          eventId: event.id,
          decision: candidateDecision,
          reason: candidate.decisionReason,
          delta: candidate.delta,
          gateResults: candidate.gateResults,
        }],
        stateBefore,
        stateAfter: this.worldVM.getState().map(triple => ({ ...triple })),
        appliedRules: [],
        gateResults: candidate.gateResults,
      };
    }

    const realization = this.realize(candidate);
    const wasApplied = realization.decision === "dispatch";

    return {
      overallStatus: realization.decision === "dispatch" ? "success" : realization.decision,
      eventResults: [{
        eventId: event.id,
        decision: realization.decision,
        reason: realization.reason ?? candidate.decisionReason,
        delta: candidate.delta,
        gateResults: candidate.gateResults,
        substrateResults: candidate.substrateResults,
      }],
      stateBefore: stateBefore,
      stateAfter: this.worldVM.getState().map(triple => ({ ...triple })),
      appliedRules: wasApplied ? [{
        ruleId: candidate.rule.id,
        version: candidate.rule.version,
        bindings: candidate.bindings
      }] : [],
      gateResults: candidate.gateResults
    };
  }
}
