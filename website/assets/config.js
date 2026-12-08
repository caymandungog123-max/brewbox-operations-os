/* The Brew Box — public site config (publishable key only; safe to be public) */
window.TBB = {
  SUPABASE_URL: 'https://ebvwhzchflwdrkgwshsl.supabase.co',
  SUPABASE_KEY: 'sb_publishable_cTAm_w2CaA9iLWdorhFw7w_o0YYaeJL',
  fn: function (name) { return this.SUPABASE_URL + '/functions/v1/' + name; },
  rest: function (path) {
    return fetch(this.SUPABASE_URL + '/rest/v1/' + path, { headers: { apikey: this.SUPABASE_KEY, Accept: 'application/json' } })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); });
  },
  post: function (name, body) {
    return fetch(this.fn(name), { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: this.SUPABASE_KEY }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { j._status = r.status; return j; }); });
  },
  media: function (slug) {
    return { poster: 'assets/img/poster/' + slug + '.jpg', video: 'assets/vid/' + slug + '.mp4?v=2', img: 'assets/img/cut/' + slug + '.webp' };
  },
  peso: function (n) { return '₱' + Number(n).toLocaleString('en-PH'); }
};
