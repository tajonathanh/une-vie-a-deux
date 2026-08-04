'use strict';

const STATE_ALIASES = {
  age: 'age',
  argent: 'argent',
  sante: 'sante',
  bonheur: 'bonheur',
  stress: 'stress',
  intelligence: 'intelligence',
  reputation: 'reputation',
  etudes: 'etudes',
  metier: 'metier',
  relation: 'relation',
  mariage: 'mariage',
  enfants: 'enfants',
  entreprise: 'entreprise',
  historiqueChoix: 'historiqueChoix',
  traits: 'traits',
};

function matchesNumber(value, condition) {
  if (typeof condition === 'number') return value === condition;
  if (!condition || typeof condition !== 'object') return false;
  if (condition.min !== undefined && value < condition.min) return false;
  if (condition.max !== undefined && value > condition.max) return false;
  if (condition.equals !== undefined && value !== condition.equals) return false;
  return true;
}

function matchesValue(value, condition) {
  if (Array.isArray(condition)) return condition.includes(value);
  if (!condition || typeof condition !== 'object') return value === condition;
  if (condition.equals !== undefined && value !== condition.equals) return false;
  if (condition.not !== undefined && value === condition.not) return false;
  if (condition.oneOf !== undefined && !condition.oneOf.includes(value)) return false;
  return true;
}

function matchesCollection(values, condition) {
  const collection = Array.isArray(values) ? values : [];
  if (Array.isArray(condition)) return condition.every((value) => collection.includes(value));
  if (!condition || typeof condition !== 'object') return false;
  if (condition.includes !== undefined && !collection.includes(condition.includes)) return false;
  if (condition.allOf !== undefined && !condition.allOf.every((value) => collection.includes(value))) return false;
  if (condition.anyOf !== undefined && !condition.anyOf.some((value) => collection.includes(value))) return false;
  if (condition.noneOf !== undefined && condition.noneOf.some((value) => collection.includes(value))) return false;
  return true;
}

function matchesCondition(key, condition, state) {
  const stateKey = STATE_ALIASES[key] || key;
  const value = state[stateKey];

  if (key === 'historiqueChoix' || key === 'traits') return matchesCollection(value, condition);
  if (key === 'enfants' && typeof condition === 'object' && !Array.isArray(condition)) {
    return matchesNumber(Number(value || 0), condition);
  }
  if (typeof value === 'number') return matchesNumber(value, condition);
  return matchesValue(value, condition);
}

function areConditionsMet(conditions, state = {}) {
  if (!conditions || Object.keys(conditions).length === 0) return true;
  return Object.entries(conditions).every(([key, condition]) => matchesCondition(key, condition, state));
}

module.exports = { areConditionsMet };
