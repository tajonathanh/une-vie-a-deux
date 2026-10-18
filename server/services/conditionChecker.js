'use strict';

function matchesNumber(value, condition) {
  if (typeof condition === 'number') return value === condition;
  if (!condition || typeof condition !== 'object') return false;
  if (condition.min !== undefined && value < condition.min) return false;
  if (condition.max !== undefined && value > condition.max) return false;
  if (condition.equals !== undefined && value !== condition.equals) return false;
  if (condition.contains !== undefined) return false; // contains : chaînes seulement
  return true;
}

function matchesValue(value, condition) {
  if (Array.isArray(condition)) return condition.includes(value);
  if (!condition || typeof condition !== 'object') return value === condition;
  if (condition.equals !== undefined && value !== condition.equals) return false;
  if (condition.not !== undefined && value === condition.not) return false;
  if (condition.oneOf !== undefined && !condition.oneOf.includes(value)) return false;
  if (condition.contains !== undefined && !(typeof value === 'string' && value.includes(condition.contains))) return false;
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
  if (condition.has !== undefined && !condition.has.every((value) => collection.includes(value))) return false;
  if (condition.not !== undefined && condition.not.some((value) => collection.includes(value))) return false;
  return true;
}

// Chemin pointe ("duo.complicite", "autre.pnj.mere") dans le contexte.
function getPath(ctx, key) {
  return key.split('.').reduce((obj, part) => (obj == null ? undefined : obj[part]), ctx);
}

const COLLECTION_KEYS = ['includes', 'allOf', 'anyOf', 'noneOf', 'has'];

function matchesCondition(key, condition, ctx) {
  const value = getPath(ctx, key);

  if (condition && typeof condition === 'object' && !Array.isArray(condition) && condition.exists !== undefined) {
    if ((value != null) !== condition.exists) return false;
    if (Object.keys(condition).length === 1 || value == null) return true;
  }
  const isObj = condition && typeof condition === 'object' && !Array.isArray(condition);
  // `not` : tableau => operateur de collection, sinon operateur scalaire
  const isCollection = Array.isArray(value)
    || (isObj && (COLLECTION_KEYS.some((k) => k in condition) || (value == null && Array.isArray(condition.not))));
  if (isCollection) return matchesCollection(value, condition);
  // valeur absente : seuls not/exists peuvent etre vrais, jamais min/max
  if (value == null) return !(isObj && ('min' in condition || 'max' in condition)) && matchesValue(value, condition);
  if (typeof value === 'number') return matchesNumber(value, condition);
  return matchesValue(value, condition);
}

function areConditionsMet(conditions, ctx = {}) {
  if (!conditions || Object.keys(conditions).length === 0) return true;
  return Object.entries(conditions).every(([key, condition]) => matchesCondition(key, condition, ctx));
}

module.exports = { areConditionsMet };
