export const state: any = (globalThis as any).__state = { ps: { resend_api_key: "re_test", resend_from: null }, issued: null, rpcCalls: [] };
export function admin() {
  return {
    from: (_t: string) => ({ select: () => ({ eq: () => ({ single: async () => ({ data: state.ps }) }) }) }),
    rpc: async (_n: string, a: any) => { state.rpcCalls.push(a.p); return { data: state.issued ?? { id: "11111111-1111-1111-1111-111111111111", code: "654321", target: "juan@example.com", name: "Juan" } }; },
  };
}
export const cors = () => ({});
export const siteFor = () => "https://thebrewbox.onrender.com";
export const json = (_r: Request, d: unknown, s = 200) => new Response(JSON.stringify(d), { status: s });
