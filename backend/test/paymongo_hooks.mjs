// Node module hook for paymongo_fn_test.mjs: the Supabase client import becomes a tiny stand-in (no network, no install).
export async function resolve(spec, ctx, next) {
  if (spec.startsWith("jsr:@supabase/supabase-js")) return { url: "data:text/javascript,export const createClient=()=>{throw new Error('no db in tests')};export const SupabaseClient=class{}", shortCircuit: true };
  return next(spec, ctx);
}
