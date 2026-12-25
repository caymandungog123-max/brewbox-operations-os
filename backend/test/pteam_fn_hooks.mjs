export async function resolve(spec, ctx, next) {
  if (spec.startsWith('jsr:') || spec.startsWith('npm:')) return { url: 'data:text/javascript,export const createClient=()=>globalThis.__fake;export class SupabaseClient{};export default {};', shortCircuit: true };
  return next(spec, ctx);
}
