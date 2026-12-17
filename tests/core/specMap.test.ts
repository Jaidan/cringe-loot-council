import { expect, test } from 'vitest';
import { guessSimProfile, SIM_PROFILES } from '../../src/core/specMap';

test.each([
  ['Warrior', 'Fury', 'warrior-fury'], ['Warrior', 'Arms', 'warrior-arms'], ['Warrior', 'Protection', 'warrior-protection'],
  ['Paladin', 'Retribution', 'paladin-retribution'], ['Paladin', 'Protection', 'paladin-protection'],
  ['Hunter', 'Marksmanship', 'hunter-ranged'], ['Hunter', 'Beast Mastery', 'hunter-ranged'], ['Hunter', 'Survival', 'hunter-ranged'],
  ['Rogue', 'Combat', 'rogue'], ['Rogue', 'Assassination', 'rogue-assassination'], ['Rogue', 'Subtlety', 'rogue-subtlety'],
  ['Priest', 'Shadow', 'priest-shadow'], ['Shaman', 'Elemental', 'shaman-elemental'], ['Shaman', 'Enhancement', 'shaman-enhancement'],
  ['Mage', 'Fire', 'mage-fire'], ['Mage', 'Frost', 'mage-frost'], ['Mage', 'Arcane', 'mage-fire'],
  ['Warlock', 'Destruction', 'warlock'], ['Druid', 'Balance', 'druid-balance'], ['Druid', 'Feral', 'druid-feral-cat'],
  ['Druid', 'Guardian', 'druid-feral-bear'],
])('%s %s → %s', (cls, spec, slug) => { expect(guessSimProfile(cls, spec)).toBe(slug); });

test('healers and unknowns get null', () => {
  expect(guessSimProfile('Priest', 'Holy')).toBeNull();
  expect(guessSimProfile('Druid', 'Restoration')).toBeNull();
  expect(guessSimProfile('Paladin', null)).toBeNull();
});
test('profile list has the 21 Lyporp slugs', () => { expect(SIM_PROFILES.length).toBe(21); });
