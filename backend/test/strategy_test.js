// node backend/test/strategy_test.js — made-up report, no real figures
const assert = require('assert');
const S = require('../../website/assets/strategy.js');
const csv = ['"SHOP"', '"01/02/2030 00:00:00 - 01/02/2030 23:59:59"', '', '"Sales Information"', '"Net Sales","1,000.00"', '"Total Sales","1,120.00"',
  '"Total Cost","400.00"', '"Gross Profit","600.00"', '"Number of Sales Transactions","4"', '"Member/Non-Member Sales","280.00/840.00"', '"Member/Non-Member Sales Quantity","1/3"', '',
  '"Sales by Product"', '"Product Name","Category","Gross Sales","Barcode","Quantity Sold","Total Cost","Total Discount Given","Total Profit"',
  '"HERO DRINK","A","250.00","","1","50.00","0.00","200.00"', '"PLAIN, DRINK","A","750.00","","3","350.00","0.00","400.00"', '',
  '"Total Settlement by Payment Method"', '"Cash","1120.00"', '"Total Settlement","1120.00"'].join('\r\n');
const r = S.parseQashier(csv);
assert.equal(r.day, '2030-02-01'); assert.equal(r.total_sales, 1120); assert.equal(r.net_sales, 1000); assert.equal(r.txns, 4);
assert.equal(r.products[1].name, 'PLAIN, DRINK'); assert.equal(r.member_txns, 1);
const m = S.monthStats([r], 'hero');
assert.equal(m.auto.aov, 280); assert.equal(m.auto.hero_share, 25); assert.equal(m.auto.member_share, 25); assert.equal(m.auto.daily_profit, 600);
assert.equal(S.score(90, 100), 90); assert.equal(S.score(200, 100), 120); assert.equal(S.score(10, 20, true), 120); assert.equal(S.score(null, 5), null);
assert.equal(S.band(null)[0], 'Not scored'); assert.equal(S.band(70)[0], 'Coach');
assert.throws(() => S.parseQashier(csv.replace('- 01/02/2030', '- 05/02/2030')), /more than one day/);
assert.throws(() => S.parseQashier('a,b'), /No report date/);
console.log('strategy: all checks passed');
