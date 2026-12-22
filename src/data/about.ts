// What the first-run questions collect (11/12, Tyson): country (required), age group and occupation (may be
// skipped). Asked once: new accounts and guests right after sign-in, everyone who already used Seas the next time they
// open the app. Kept on this phone; a signed-in account also sends it to the server (supabase/022, function set_about)
// for recommendations and for knowing who uses Seas. Never shown on a profile.
import { useMemo } from 'react';
import { kvGet, kvSet, useDbVersion } from './db';
import { currentAccount } from './auth';
import { getCountry, setCountry } from './country';

export type AgeGroup = 'u18' | '18_24' | '25_34' | '35p';
export type Occupation = 'student' | 'working' | 'between' | 'na';
export const AGE_GROUPS: AgeGroup[] = ['u18', '18_24', '25_34', '35p'];
export const OCCUPATIONS: Occupation[] = ['student', 'working', 'between', 'na'];

type About = { done: boolean; country?: string; age?: AgeGroup | null; job?: Occupation | null; language?: string; sent?: string };
const KEY = 'zyx.about';
const sb = () => (require('../backend/supabase') as typeof import('../backend/supabase')).supabase;

export const getAbout = (): About => kvGet<About>(KEY) ?? { done: false };
export function useAboutDone(): boolean {
  const v = useDbVersion();
  return useMemo(() => getAbout().done, [v]);
}

export function saveAbout(a: { country: string; age: AgeGroup | null; job: Occupation | null; language: string }) {
  kvSet(KEY, { ...a, done: true });
  setCountry(a.country);
  void pushAbout();
}

// Send the answers of this phone to the signed-in account (once per account; tried again on the next app start)
export async function pushAbout() {
  const a = getAbout();
  const acc = currentAccount();
  if (!a.done || !acc?.id || a.sent === acc.id) return;
  try {
    const { error } = await sb().rpc('set_about', { p_country: a.country ?? getCountry(), p_age_group: a.age ?? null, p_occupation: a.job ?? null, p_language: a.language ?? null });
    if (!error) kvSet(KEY, { ...getAbout(), sent: acc.id });
  } catch {}
}

// A phone that never asked: an account that already answered elsewhere is not asked again. true = answered before
export async function pullAbout(): Promise<boolean> {
  if (getAbout().done) return true;
  const acc = currentAccount();
  if (!acc?.id) return false;
  try {
    const { data, error } = await sb().rpc('my_about');
    const row = error ? null : (data as { country?: string; age_group?: AgeGroup; occupation?: Occupation; language?: string } | null);
    if (!row) return false;
    kvSet(KEY, { done: true, country: row.country, age: row.age_group ?? null, job: row.occupation ?? null, language: row.language, sent: acc.id });
    if (row.country) setCountry(row.country);
    return true;
  } catch {
    return false;
  }
}
