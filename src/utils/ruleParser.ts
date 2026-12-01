import * as fs from 'fs';
import * as path from 'path';
import { TransitionRule } from '../types';

/**
 * Reads and parses a JSON file containing transition rules.
 * @param filePath - The path to the JSON file.
 * @returns A list of TransitionRules.
 */
export function loadTransitionRules(filePath: string): TransitionRule[] {
  try {
    const absolutePath = path.resolve(filePath);
    const data = fs.readFileSync(absolutePath, 'utf8');
    const rules: TransitionRule[] = JSON.parse(data);
    
    // If the JSON is an array of rules
    if (Array.isArray(rules)) {
      return rules;
    }
    // If the JSON is a single rule object
    return [rules];
  } catch (error) {
    console.error(`Error loading transition rules from ${filePath}:`, error);
    return [];
  }
}
