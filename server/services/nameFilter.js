'use strict';
// Filtre de noms pour le classement public (le nom en jeu reste intact).
// Mots courts ou présents dans de vrais prénoms : mot entier seulement (sinon Constance, Cassandra...).
const WORDS = new Set([
  'con', 'cons', 'conne', 'connes', 'pute', 'putes', 'nazi', 'nazis', 'pd', 'fdp',
  'ntm', 'bite', 'bites', 'cul', 'culs', 'nique', 'niquer', 'tg', 'ass', 'cunt',
  'slut', 'whore', 'dick', 'cock', 'merde', 'zob', 'chienne', 'porc',
  'pede', 'pedes', 'negre', 'negres', 'negro', 'shit', 'retard',
]);
// >= 5 lettres, sans ambiguité : aussi cherchés en sous-chaîne (shortcut: "nique" exclu, Dominique).
const LONG = [
  'connard', 'connasse', 'salope', 'salaud', 'encule', 'batard', 'enfoire', 'fuck', 'bitch', 'nigger',
  'nigga', 'hitler', 'pedophile', 'pedale', 'tapette', 'branleur', 'faggot',
  'suceur', 'putain', 'pouffiasse', 'bougnoule', 'youpin', 'sidaique', 'petasse', 'couille',
];
const LEET = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', '@': 'a', $: 's' };

function isOffensive(name) {
  const s = String(name).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[013457@$]/g, (c) => LEET[c]);
  const words = s.split(/[^a-z]+/).filter(Boolean);
  const letters = words.join('');
  return words.some((w) => WORDS.has(w)) || LONG.some((b) => letters.includes(b));
}

module.exports = { isOffensive };
