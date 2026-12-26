import * as esbuild from '/tmp/tools/node_modules/esbuild/lib/main.js';
await esbuild.build({ entryPoints: [process.argv[2]], bundle: true, format: 'esm', outfile: '/tmp/otptest/otp.mjs', platform: 'node',
  plugins: [{ name: 'fake', setup(b) { b.onResolve({ filter: /shared\.ts$/ }, () => ({ path: new URL('./fake_shared.ts', import.meta.url).pathname })); } }] });
